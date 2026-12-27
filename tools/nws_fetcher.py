import hashlib
import logging
from datetime import datetime, timezone

import requests

from config.constants import HTTP_FETCH_TIMEOUT_SECONDS, HTTP_USER_AGENT, DisasterType, Severity
from config.schemas import IncidentReport

logger = logging.getLogger(__name__)

# First match wins, so specific phrases come before general ones.
NWS_TYPE_MAP = [
    ("tsunami", DisasterType.TSUNAMI),
    ("hurricane", DisasterType.CYCLONE),
    ("typhoon", DisasterType.CYCLONE),
    ("tropical storm", DisasterType.CYCLONE),
    ("storm surge", DisasterType.CYCLONE),
    ("flood", DisasterType.FLOOD),
    ("debris flow", DisasterType.LANDSLIDE),
    ("avalanche", DisasterType.AVALANCHE),
    ("fire weather", DisasterType.FIRE),
    ("red flag", DisasterType.FIRE),
    ("fire warning", DisasterType.FIRE),
    ("extreme heat", DisasterType.HEATWAVE),
    ("excessive heat", DisasterType.HEATWAVE),
    ("ashfall", DisasterType.VOLCANO),
    ("volcano", DisasterType.VOLCANO),
    ("tornado", DisasterType.STORM),
    ("thunderstorm", DisasterType.STORM),
    ("blizzard", DisasterType.STORM),
    ("winter storm", DisasterType.STORM),
    ("ice storm", DisasterType.STORM),
    ("snow squall", DisasterType.STORM),
    ("high wind", DisasterType.STORM),
    ("dust storm", DisasterType.STORM),
]


class NWSFetcher:
    """
    Active US weather alerts from the National Weather Service API.
    https://www.weather.gov/documentation/services-web-api — no key needed.

    The Atom feed this used to read (alerts.weather.gov) has been retired and
    no longer resolves, so the source had been silently returning nothing.
    """

    URL = "https://api.weather.gov/alerts/active"

    def __init__(self):
        # Alerts dropped for having no polygon; surfaced on the Sources page.
        self.unmapped = 0

    def fetch_alerts(self, limit: int = 20) -> list[IncidentReport]:
        """Severe and extreme alerts that carry a polygon. [] on failure."""
        try:
            return self.fetch(limit)
        except (requests.RequestException, ValueError) as e:
            logger.error(f"NWS fetch failed: {e}")
            return []

    def fetch(self, limit: int = 150) -> list[IncidentReport]:
        """As fetch_alerts, but raises so the live feed can report the outage."""
        resp = requests.get(
            self.URL,
            params={"status": "actual", "message_type": "alert,update", "severity": "Extreme,Severe"},
            headers={"User-Agent": HTTP_USER_AGENT, "Accept": "application/geo+json"},
            timeout=HTTP_FETCH_TIMEOUT_SECONDS,
        )
        resp.raise_for_status()
        incidents, self.unmapped = [], 0
        for feature in resp.json().get("features", []):
            incident = self._feature_to_incident(feature)
            if incident is None:
                continue
            if not incident.has_coordinates():
                self.unmapped += 1
                continue
            incidents.append(incident)
        incidents.sort(key=lambda i: i.severity != "critical")
        logger.info(f"NWS: {len(incidents)} mapped alerts, {self.unmapped} without a polygon")
        return incidents[:limit]

    def _feature_to_incident(self, feature: dict) -> IncidentReport | None:
        """Map one alert feature -> IncidentReport, or None if not disaster-relevant."""
        p = feature.get("properties") or {}
        event = (p.get("event") or "").lower()
        disaster_type = next((t for phrase, t in NWS_TYPE_MAP if phrase in event), None)
        if disaster_type is None or not p.get("id"):
            return None

        # A watch means "possible"; a warning means "happening or imminent".
        if p.get("severity") == "Extreme":
            severity = Severity.CRITICAL
        elif "watch" in event:
            severity = Severity.MEDIUM
        else:
            severity = Severity.HIGH

        lat = lon = None
        area = feature.get("geometry")
        if area:
            from shapely.geometry import shape

            c = shape(area).representative_point()
            lat, lon = round(c.y, 4), round(c.x, 4)

        incident = IncidentReport(
            # Hash of the agency's own identifier: stable across restarts.
            id="nws-" + hashlib.sha1(p["id"].encode("utf-8")).hexdigest()[:10],
            title=f"{p['event']}: {(p.get('areaDesc') or 'United States').split(';')[0].strip()}",
            source="nws",
            location=p.get("areaDesc") or "United States",
            lat=lat,
            lon=lon,
            disaster_type=disaster_type,
            severity=severity,
            timestamp=_parse_time(p.get("onset") or p.get("effective") or p.get("sent")),
            raw_text="\n\n".join(filter(None, [p.get("headline"), p.get("description"), p.get("instruction")])),
            country_code="US",
            source_severity=p.get("severity"),
            issued_at=_parse_time(p["sent"]) if p.get("sent") else None,
            expires=_parse_time(p.get("ends") or p.get("expires")),
            official_area_geojson=area,
        )
        incident.apply_source_reliability()
        return incident


def _parse_time(value: str | None) -> datetime:
    try:
        return datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return datetime.now(timezone.utc)
