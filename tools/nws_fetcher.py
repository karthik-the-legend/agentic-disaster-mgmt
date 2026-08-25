import feedparser
import hashlib
import logging
import re
import requests
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

from config.constants import DisasterType, HTTP_FETCH_TIMEOUT_SECONDS, Severity
from config.schemas import IncidentReport

logger = logging.getLogger(__name__)

# NWS alert type -> DisasterType mapping
NWS_TYPE_MAP = {
    "flood warning": DisasterType.FLOOD,
    "flood watch": DisasterType.FLOOD,
    "flash flood warning": DisasterType.FLOOD,
    "tornado warning": DisasterType.CYCLONE,
    "hurricane warning": DisasterType.CYCLONE,
    "typhoon warning": DisasterType.CYCLONE,
    "fire weather watch": DisasterType.FIRE,
    "red flag warning": DisasterType.FIRE,
    "tsunami warning": DisasterType.TSUNAMI,
}

NWS_SEVERITY_MAP = {
    "warning": Severity.HIGH,
    "watch": Severity.MEDIUM,
    "advisory": Severity.LOW,
    "statement": Severity.LOW,
}


class NWSFetcher:
    """
    Parses NWS Atom RSS feed for severe weather alerts.
    Feed URL: https://alerts.weather.gov/cap/us.php?x=1
    """

    FEED_URL = "https://alerts.weather.gov/cap/us.php?x=1"

    def fetch_alerts(self, limit: int = 20) -> list[IncidentReport]:
        """
        Fetch current NWS severe weather alerts.
        Returns IncidentReport list filtered to disaster-relevant alerts only.
        """
        # feedparser.parse(url) hands the URL to urllib internally, which
        # has no timeout by default and can hang indefinitely on a stalled
        # connection. Fetch the bytes ourselves with an explicit timeout,
        # then hand feedparser the content instead of the URL.
        try:
            resp = requests.get(self.FEED_URL, timeout=HTTP_FETCH_TIMEOUT_SECONDS)
            resp.raise_for_status()
        except requests.RequestException as e:
            logger.error(f"NWS feed fetch failed: {e}")
            return []

        try:
            feed = feedparser.parse(resp.content)
        except Exception as e:
            logger.error(f"NWS feed parse failed: {e}")
            return []

        incidents = []
        for entry in feed.entries[:limit]:
            incident = self._entry_to_incident(entry)
            if incident:
                incidents.append(incident)

        logger.info(f"NWS: {len(incidents)} disaster-relevant alerts parsed")
        return incidents

    def _entry_to_incident(self, entry) -> IncidentReport | None:
        """Parse a single RSS entry -> IncidentReport."""
        title = getattr(entry, "title", "").lower()

        disaster_type = DisasterType.UNKNOWN
        for alert_phrase, d_type in NWS_TYPE_MAP.items():
            if alert_phrase in title:
                disaster_type = d_type
                break

        if disaster_type == DisasterType.UNKNOWN:
            return None

        severity = Severity.LOW
        for keyword, sev in NWS_SEVERITY_MAP.items():
            if keyword in title:
                severity = sev
                break

        location_match = re.search(r"for (.+?) by", title, re.IGNORECASE)
        location = location_match.group(1) if location_match else "USA"

        try:
            pub = parsedate_to_datetime(entry.published)
        except Exception:
            pub = datetime.now(timezone.utc)

        # Stable, reproducible ID: Python's built-in hash() is randomized
        # per-process (PYTHONHASHSEED) for strings, which broke dedup and
        # ID reproducibility across restarts. Use a fixed hash instead.
        stable_id = hashlib.sha1(entry.link.encode("utf-8")).hexdigest()[:10]

        incident = IncidentReport(
            id=f"nws-{stable_id}",
            title=getattr(entry, "title", "NWS Alert"),
            source="nws",
            location=location,
            disaster_type=disaster_type,
            severity=severity,
            timestamp=pub,
            raw_text=getattr(entry, "summary", ""),
        )
        incident.apply_source_reliability()
        return incident
