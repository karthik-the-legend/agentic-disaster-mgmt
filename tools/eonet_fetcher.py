import logging
from datetime import datetime

import requests

from config.constants import HTTP_USER_AGENT, DisasterType, Severity
from config.schemas import IncidentReport

logger = logging.getLogger(__name__)

# seaLakeIce, dustHaze and similar categories are observations, not incidents.
EONET_TYPE_MAP = {
    "wildfires": DisasterType.FIRE,
    "severeStorms": DisasterType.CYCLONE,
    "volcanoes": DisasterType.VOLCANO,
    "floods": DisasterType.FLOOD,
    "landslides": DisasterType.LANDSLIDE,
}


class EONETFetcher:
    """NASA Earth Observatory Natural Event Tracker. No key needed."""

    URL = "https://eonet.gsfc.nasa.gov/api/v3/events"

    def fetch(self, days_back: int = 10, limit: int = 100) -> list[IncidentReport]:
        resp = requests.get(
            self.URL,
            params={"status": "open", "days": days_back, "limit": limit,
                    "category": ",".join(EONET_TYPE_MAP)},
            headers={"User-Agent": HTTP_USER_AGENT},
            timeout=25,
        )
        resp.raise_for_status()
        incidents = [i for i in map(self._to_incident, resp.json().get("events", [])) if i]
        logger.info(f"EONET: {len(incidents)} open events")
        return incidents

    def _to_incident(self, event: dict) -> IncidentReport | None:
        try:
            title = event["title"]
            # Planned burns are listed alongside wildfires. They are not incidents.
            if "prescribed fire" in title.lower():
                return None
            disaster_type = EONET_TYPE_MAP[event["categories"][0]["id"]]
            points = [g for g in event["geometry"] if g["type"] == "Point"]
            first, last = points[0], points[-1]
            lon, lat = last["coordinates"][:2]
            size, unit = last.get("magnitudeValue"), last.get("magnitudeUnit")
            metrics, severity = {}, Severity.MEDIUM
            if unit == "acres" and size:
                metrics["area_km2"] = round(size * 0.00404686, 2)
                severity = (
                    Severity.HIGH if size >= 25_000 else Severity.MEDIUM if size >= 1_000 else Severity.LOW
                )
            elif unit == "kts" and size:
                metrics["wind_kmh"] = round(size * 1.852)
                severity = (
                    Severity.CRITICAL if size >= 96 else Severity.HIGH if size >= 64 else Severity.MEDIUM
                )
            incident = IncidentReport(
                id=f"eonet-{event['id'].removeprefix('EONET_')}",
                title=title,
                source="eonet",
                location=title,
                lat=round(lat, 4),
                lon=round(lon, 4),
                disaster_type=disaster_type,
                severity=severity,
                timestamp=datetime.fromisoformat(first["date"]),
                updated_timestamp=datetime.fromisoformat(last["date"]),
                raw_text=f"{title}. {event.get('description') or ''} "
                + (f"Latest reported size: {size:g} {unit}." if size else ""),
                source_url=(event.get("sources") or [{}])[0].get("url"),
                metrics=metrics,
            )
            incident.apply_source_reliability()
            return incident
        except (KeyError, IndexError, TypeError, ValueError) as e:
            logger.warning(f"Could not parse EONET event: {e}")
            return None
