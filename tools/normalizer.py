import hashlib
import logging
from datetime import datetime, timezone
from typing import Union

from config.constants import DISASTER_KEYWORDS, DisasterType, Severity
from config.schemas import IncidentReport, RawNewsItem

logger = logging.getLogger(__name__)

# Keyword intensity -> severity score thresholds
SEVERITY_KEYWORDS = {
    Severity.CRITICAL: [
        "catastrophic",
        "mass casualties",
        "thousands dead",
        "magnitude 7",
        "magnitude 8",
        "major tsunami",
        "category 4",
        "category 5",
    ],
    Severity.HIGH: [
        "deadly",
        "fatalities",
        "evacuation ordered",
        "magnitude 6",
        "hundreds displaced",
        "emergency declared",
        "category 3",
        "severe flooding",
    ],
    Severity.MEDIUM: [
        "warning issued",
        "alert",
        "watch",
        "moderate damage",
        "magnitude 5",
        "flooding reported",
        "injuries",
    ],
}


def normalize(
    raw_item: Union[RawNewsItem, dict],
    source_type: str,
) -> IncidentReport | None:
    """
    Normalize any raw source item into a clean IncidentReport.

    Args:
        raw_item: A RawNewsItem, or a dict with title/description/url.
        source_type: "newsapi" | "usgs" | "nws" | "manual"

    Returns:
        IncidentReport or None if item cannot be normalized.
    """
    try:
        if source_type == "newsapi":
            return _normalize_news(raw_item)
        elif source_type == "manual":
            return _normalize_manual(raw_item)
        else:
            logger.warning(f"Unknown source_type: {source_type}")
            return None
    except Exception as e:
        logger.error(f"Normalization failed for {source_type}: {e}")
        return None


def _normalize_news(item: RawNewsItem) -> IncidentReport | None:
    """Convert RawNewsItem -> IncidentReport."""
    if not item.title:
        return None

    text = item.full_text  # Combined title + description

    disaster_type = detect_disaster_type(text)
    severity = detect_severity(text, disaster_type)

    # Generate stable ID from URL hash
    incident_id = f"news-{item.url_hash[:8]}"

    incident = IncidentReport(
        id=incident_id,
        title=item.title,
        source=f"newsapi:{item.source_name}",
        location=extract_location_hint(text),
        disaster_type=disaster_type,
        severity=severity,
        timestamp=item.published_at,
        raw_text=text,
        processed=False,
    )
    incident.apply_source_reliability()
    return incident


def _normalize_manual(raw: dict) -> IncidentReport | None:
    """
    Normalize manually entered text (from dashboard trigger).
    dict must have at least 'text' key.
    """
    text = raw.get("text", "")
    if not text:
        return None

    text_lower = text.lower()
    disaster_type = detect_disaster_type(text_lower)
    severity = detect_severity(text_lower, disaster_type)
    uid = hashlib.md5(text.encode()).hexdigest()[:8]

    incident = IncidentReport(
        id=f"manual-{uid}",
        title=raw.get("title", text[:80]),
        source="manual",
        location=raw.get("location", extract_location_hint(text_lower)),
        lat=raw.get("lat"),
        lon=raw.get("lon"),
        disaster_type=disaster_type,
        severity=severity,
        timestamp=datetime.now(timezone.utc),
        raw_text=text,
    )
    incident.apply_source_reliability()
    return incident


# ─────────────────────────────────────────────────────────────────────────────
# HELPER FUNCTIONS — exported for use in agents
# ─────────────────────────────────────────────────────────────────────────────


def detect_disaster_type(text: str) -> DisasterType:
    """
    Detect disaster type from text using keyword scoring.
    Returns the type with the most keyword matches.
    Falls back to DisasterType.UNKNOWN if no match.
    """
    text_lower = text.lower()
    scores: dict[DisasterType, int] = {}

    for d_type, keywords in DISASTER_KEYWORDS.items():
        score = sum(1 for kw in keywords if kw in text_lower)
        if score > 0:
            scores[d_type] = score

    if not scores:
        return DisasterType.UNKNOWN

    return max(scores, key=scores.get)


def detect_severity(text: str, disaster_type: DisasterType) -> Severity:
    """
    Heuristic severity detection from text.
    Checks CRITICAL -> HIGH -> MEDIUM -> defaults to LOW.
    """
    text_lower = text.lower()

    for severity in [Severity.CRITICAL, Severity.HIGH, Severity.MEDIUM]:
        keywords = SEVERITY_KEYWORDS.get(severity, [])
        if any(kw in text_lower for kw in keywords):
            return severity

    return Severity.LOW


def extract_location_hint(text: str) -> str:
    """
    Extract the most likely location string from text.
    Uses a list of known Indian and global disaster-prone locations.
    Falls back to "Location Unknown" if nothing matches.

    Note: GeoCoder (Day 9) will convert this -> (lat, lon).
    """
    KNOWN_LOCATIONS = [
        "chennai",
        "mumbai",
        "kolkata",
        "delhi",
        "bangalore",
        "hyderabad",
        "gujarat",
        "odisha",
        "assam",
        "uttarakhand",
        "kerala",
        "andaman",
        "rajasthan",
        "bihar",
        "west bengal",
        "uttar pradesh",
        "himachal",
        "nagaland",
        "manipur",
        "india",
        "japan",
        "indonesia",
        "philippines",
        "chile",
    ]
    text_lower = text.lower()
    for loc in KNOWN_LOCATIONS:
        if loc in text_lower:
            return loc.title()

    return "Location Unknown"
