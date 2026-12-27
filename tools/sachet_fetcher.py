import logging
import math
from datetime import datetime, timedelta, timezone

import requests

from config.constants import HTTP_FETCH_TIMEOUT_SECONDS, HTTP_USER_AGENT, DisasterType, Severity
from config.schemas import IncidentReport

logger = logging.getLogger(__name__)

IST = timezone(timedelta(hours=5, minutes=30))

# Matched against SACHET's free-text "disaster_type"; first match wins.
SACHET_TYPE_MAP = [
    ("tsunami", DisasterType.TSUNAMI),
    ("cyclon", DisasterType.CYCLONE),
    ("avalanche", DisasterType.AVALANCHE),
    ("landslide", DisasterType.LANDSLIDE),
    ("earthquake", DisasterType.EARTHQUAKE),
    ("flood", DisasterType.FLOOD),
    ("fire", DisasterType.FIRE),
    ("heat", DisasterType.HEATWAVE),
    ("drought", DisasterType.DROUGHT),
]

# IMD's colour code: yellow = be updated, orange = be prepared, red = take action.
COLOUR_SEVERITY = {
    "red": Severity.CRITICAL,
    "orange": Severity.HIGH,
    "yellow": Severity.MEDIUM,
    "green": Severity.LOW,
}


class SachetFetcher:
    """
    Live alerts for India from SACHET, NDMA's Common Alerting Protocol
    platform. It carries warnings issued by the State Disaster Management
    Authorities, IMD, CWC, INCOIS and others. No key needed.
    """

    URL = "https://sachet.ndma.gov.in/cap_public_website/FetchAllAlertDetails"
    ALERT_URL = "https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier={}"

    def fetch(self, limit: int = 200) -> list[IncidentReport]:
        resp = requests.get(
            self.URL, headers={"User-Agent": HTTP_USER_AGENT}, timeout=HTTP_FETCH_TIMEOUT_SECONDS
        )
        resp.raise_for_status()
        now = datetime.now(timezone.utc)
        incidents = [self._to_incident(a) for a in resp.json()]
        live = [i for i in incidents if i and (i.expires is None or i.expires > now)]
        logger.info(f"SACHET: {len(live)} alerts in force")
        return live[:limit]

    def _to_incident(self, alert: dict) -> IncidentReport | None:
        try:
            # "lon,lat"
            lon, lat = (float(v) for v in alert["centroid"].split(","))
            kind = alert["disaster_type"].strip()
            area = alert.get("area_description") or "India"
            issuer = alert.get("alert_source") or "NDMA SACHET"
            metrics = {}
            km2 = float(alert.get("area_covered") or 0)
            if km2 > 0 and math.isfinite(km2):
                metrics["area_km2"] = km2
            incident = IncidentReport(
                id=f"sachet-{alert['identifier']}",
                title=f"{kind}: {area}",
                source="sachet",
                location=f"{area}, India",
                lat=round(lat, 4),
                lon=round(lon, 4),
                disaster_type=next(
                    (t for phrase, t in SACHET_TYPE_MAP if phrase in kind.lower()), DisasterType.STORM
                ),
                severity=COLOUR_SEVERITY.get((alert.get("severity_color") or "").lower(), Severity.MEDIUM),
                timestamp=_parse_ist(alert.get("effective_start_time")) or datetime.now(timezone.utc),
                expires=_parse_ist(alert.get("effective_end_time")),
                raw_text=(
                    f"{alert.get('warning_message', '').strip()}\n\n"
                    f"{kind} {alert.get('severity', '').lower()} issued by {issuer}. "
                    f"Certainty: {alert.get('severity_level', 'unknown')}."
                ).strip(),
                country_code="IN",
                source_severity=" / ".join(
                    filter(None, [(alert.get("severity") or "").strip(), (alert.get("severity_color") or "").strip()])
                ) or None,
                source_url=self.ALERT_URL.format(alert["identifier"]),
                metrics=metrics,
            )
            incident.apply_source_reliability()
            return incident
        except (KeyError, ValueError, AttributeError, TypeError) as e:
            logger.warning(f"Could not parse SACHET alert: {e}")
            return None


def _parse_ist(value: str | None) -> datetime | None:
    """'Sun Dec 27 00:00:00 IST 2026' -> aware datetime."""
    try:
        return datetime.strptime(value.replace(" IST ", " "), "%a %b %d %H:%M:%S %Y").replace(tzinfo=IST)
    except (AttributeError, ValueError):
        return None
