"""
tools/live_feed.py — continuously refreshed picture of current incidents.

Polls every public source on a timer, merges reports of the same event, and
keeps the result in memory (mirrored to SQLite). No LLM is involved, so it is
free to run all day; the agents run only when an operator asks for analysis.

One source being down never hides the others: its last good data is kept and
its status says since when.
"""

import asyncio
import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Awaitable, Callable

from config.constants import SEVERITY_ORDER, LocationSource
from config.schemas import IncidentReport
from tools.database import Database
from tools.deduplication import deduplicate
from tools.eonet_fetcher import EONETFetcher
from tools.gdacs_fetcher import GDACSFetcher
from tools.nws_fetcher import NWSFetcher
from tools.places import country_at, state_at
from tools.sachet_fetcher import SachetFetcher
from tools.usgs_fetcher import USGSFetcher

logger = logging.getLogger(__name__)

# Data older than this is dropped even if its source is still unreachable:
# a stale warning shown as current is worse than a visible gap.
MAX_STALE = timedelta(hours=6)

SOURCE_INFO = {
    "sachet": {"name": "NDMA SACHET", "covers": "India: official warnings from SDMAs, IMD, CWC", "url": "https://sachet.ndma.gov.in"},
    "usgs": {"name": "USGS", "covers": "World: earthquakes of M4.5 and above, past 24 hours", "url": "https://earthquake.usgs.gov"},
    "gdacs": {"name": "GDACS", "covers": "World: quakes, cyclones, floods, volcanoes, major fires", "url": "https://www.gdacs.org"},
    "nws": {"name": "US National Weather Service", "covers": "United States: severe and extreme warnings with a mapped area", "url": "https://www.weather.gov"},
    "eonet": {"name": "NASA EONET", "covers": "World: wildfires, storms, volcanoes seen by satellite", "url": "https://eonet.gsfc.nasa.gov"},
}


class LiveFeed:
    def __init__(self, db: Database):
        self._db = db
        self._nws = NWSFetcher()
        self._fetchers: dict[str, Callable[[], list[IncidentReport]]] = {
            "sachet": SachetFetcher().fetch,
            "usgs": lambda: USGSFetcher().fetch_recent(limit=100, raise_errors=True),
            "gdacs": GDACSFetcher().fetch,
            "nws": self._nws.fetch,
            "eonet": EONETFetcher().fetch,
        }
        self._by_source: dict[str, list[IncidentReport]] = {}
        self.status = {
            k: {**info, "id": k, "ok": None, "count": 0, "last_success": None, "last_attempt": None, "note": None, "took_s": None}
            for k, info in SOURCE_INFO.items()
        }
        self.incidents: dict[str, IncidentReport] = {}
        self.updated_at: datetime | None = None
        self.refreshing = False
        self.next_due: datetime | None = None  # None when no automatic check is planned
        self._lock = asyncio.Lock()
        self._restore()

    def _restore(self) -> None:
        """
        Start from the feed saved by the last run, as if each source had just
        failed: its data shows until the source answers or it goes stale.
        """
        cutoff = datetime.now(timezone.utc) - MAX_STALE
        for body, seen in self._db.load_feed():
            try:
                incident = IncidentReport(**body)
            except ValueError as e:
                logger.warning(f"Skipping unreadable stored incident: {e}")
                continue
            if datetime.fromisoformat(seen) < cutoff or incident.source not in self.status:
                continue
            self.incidents[incident.id] = incident
            self._by_source.setdefault(incident.source, []).append(incident)
            self.status[incident.source].update(last_success=seen)
            self.status[incident.source]["count"] += 1
            self.updated_at = max(filter(None, [self.updated_at, datetime.fromisoformat(seen)]))

    async def refresh(self) -> dict[str, list[str]]:
        """Poll every source once. Returns the IDs that are new and gone."""
        async with self._lock:
            self.refreshing = True
            try:
                await asyncio.gather(*(self._poll(k) for k in self._fetchers))
                merged = await asyncio.to_thread(self._merge)
            finally:
                self.refreshing = False
            before = set(self.incidents)
            self.incidents = {i.id: i for i in merged}
            self.updated_at = datetime.now(timezone.utc)
            seen = {k: s["last_success"] for k, s in self.status.items()}
            await asyncio.to_thread(self._db.replace_feed, merged, seen)
            checks = [(k, bool(s["ok"]), s["count"]) for k, s in self.status.items()]
            await asyncio.to_thread(self._db.record_poll, merged, checks)
            now = set(self.incidents)
            return {"added": sorted(now - before), "removed": sorted(before - now)}

    async def _poll(self, key: str) -> None:
        status, started = self.status[key], time.monotonic()
        status["last_attempt"] = datetime.now(timezone.utc).isoformat()
        try:
            found = await asyncio.wait_for(asyncio.to_thread(self._fetchers[key]), timeout=60)
        except Exception as e:
            # The class name is enough for operators; full URLs stay in the log.
            logger.warning(f"Source {key} failed: {e!r}")
            status.update(ok=False, note=f"Not reachable ({type(e).__name__})")
            last = status["last_success"]
            if last and datetime.now(timezone.utc) - datetime.fromisoformat(last) > MAX_STALE:
                self._by_source.pop(key, None)
                status["count"] = 0
            return
        self._by_source[key] = found
        note = None
        if key == "nws" and self._nws.unmapped:
            note = f"{self._nws.unmapped} more alerts have no mapped area and are not shown"
        status.update(
            ok=True, count=len(found), note=note, took_s=round(time.monotonic() - started, 1),
            last_success=datetime.now(timezone.utc).isoformat(),
        )

    def _merge(self) -> list[IncidentReport]:
        now = datetime.now(timezone.utc)
        # Copies: deduplicate() mutates, and these lists are reused if a
        # source fails on the next poll.
        raw = [
            i.model_copy(deep=True)
            for items in self._by_source.values()
            for i in items
            if i.expires is None or i.expires > now
        ]
        # Merging writes timeline events, which stamp updated_timestamp with the
        # current time. Put the agency's own time back, or every alert in the
        # list claims to be minutes old.
        published = {i.id: i.updated_timestamp for i in raw}
        merged = deduplicate(raw)
        for i in merged:
            i.updated_timestamp = published[i.id]
            if i.has_coordinates():
                i.location_source = LocationSource.SOURCE_PROVIDED
                if i.country_code is None:
                    i.country_code = country_at(i.lat, i.lon)
                if i.country_code == "IN":
                    i.state = state_at(i.lat, i.lon)
        merged.sort(key=sort_key, reverse=True)
        return merged

    async def run_forever(self, interval_s: int, on_change: Callable[[dict], Awaitable[None]],
                          on_start: Callable[[], Awaitable[None]] | None = None) -> None:
        while True:
            try:
                if on_start:
                    await on_start()
                await on_change(await self.refresh())
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Feed refresh failed; retrying on the next cycle")
            self.next_due = datetime.now(timezone.utc) + timedelta(seconds=interval_s)
            await asyncio.sleep(interval_s)


def sort_key(i: IncidentReport) -> tuple:
    return SEVERITY_ORDER.get(i.severity, 0), i.updated_timestamp or i.timestamp
