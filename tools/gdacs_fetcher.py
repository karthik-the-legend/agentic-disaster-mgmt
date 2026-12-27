import logging
from datetime import datetime, timedelta, timezone

import requests

from config.constants import HTTP_USER_AGENT, DisasterType, Severity
from config.schemas import IncidentReport

logger = logging.getLogger(__name__)

GDACS_TYPE_MAP = {
    "EQ": (DisasterType.EARTHQUAKE, "Earthquake"),
    "TC": (DisasterType.CYCLONE, "Tropical cyclone"),
    "FL": (DisasterType.FLOOD, "Flood"),
    "VO": (DisasterType.VOLCANO, "Volcano"),
    "WF": (DisasterType.FIRE, "Wildfire"),
    "DR": (DisasterType.DROUGHT, "Drought"),
}

# GDACS levels estimate humanitarian impact, not physical size.
LEVEL_SEVERITY = {"green": Severity.LOW, "orange": Severity.HIGH, "red": Severity.CRITICAL}


class GDACSFetcher:
    """
    Global Disaster Alert and Coordination System (UN / European Commission).
    No key needed. https://www.gdacs.org
    """

    URL = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH"

    def fetch(self, days_back: int = 10) -> list[IncidentReport]:
        # The API returns at most 100 events. Minor wildfires alone can fill
        # that and push out floods and cyclones, so they are asked for
        # separately and only at the levels that matter.
        since = (datetime.now(timezone.utc) - timedelta(days=days_back)).strftime("%Y-%m-%d")
        features = self._query("EQ;TC;FL;VO;DR", "green;orange;red", since)
        features += self._query("WF", "orange;red", since)
        incidents = [i for i in map(self._to_incident, features) if i]
        logger.info(f"GDACS: {len(incidents)} current events")
        return incidents

    def _query(self, types: str, levels: str, since: str) -> list[dict]:
        resp = requests.get(
            self.URL,
            params={"eventlist": types, "alertlevel": levels, "fromdate": since},
            headers={"User-Agent": HTTP_USER_AGENT},
            timeout=25,
        )
        resp.raise_for_status()
        # An empty result comes back as 204 with no body.
        return resp.json().get("features", []) if resp.content else []

    def _to_incident(self, feature: dict) -> IncidentReport | None:
        try:
            p = feature["properties"]
            if str(p.get("iscurrent")).lower() != "true" or feature["geometry"]["type"] != "Point":
                return None
            disaster_type, label = GDACS_TYPE_MAP[p["eventtype"]]
            lon, lat = feature["geometry"]["coordinates"][:2]
            level = p["alertlevel"].lower()
            place = p.get("country") or p.get("eventname") or "Open ocean"
            detail = p.get("severitydata") or {}
            name = f" {p['eventname']}" if p.get("eventname") else ""
            metrics = {}
            if p["eventtype"] == "EQ" and detail.get("severity"):
                metrics["magnitude"] = float(detail["severity"])
            incident = IncidentReport(
                id=f"gdacs-{p['eventtype']}{p['eventid']}",
                title=f"{label}{name}: {place}",
                source="gdacs",
                location=place,
                lat=round(lat, 4),
                lon=round(lon, 4),
                disaster_type=disaster_type,
                severity=LEVEL_SEVERITY.get(level, Severity.MEDIUM),
                timestamp=_utc(p["fromdate"]),
                updated_timestamp=_utc(p.get("datemodified") or p["fromdate"]),
                raw_text=(
                    f"{p.get('description') or label}. {detail.get('severitytext') or ''} "
                    f"GDACS {level} alert (expected humanitarian impact)."
                ),
                source_url=(p.get("url") or {}).get("report"),
                metrics=metrics,
                source_severity=f"{p['alertlevel']} alert",
            )
            incident.apply_source_reliability()
            return incident
        except (KeyError, IndexError, TypeError, ValueError) as e:
            logger.warning(f"Could not parse GDACS event: {e}")
            return None


def _utc(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=timezone.utc)
