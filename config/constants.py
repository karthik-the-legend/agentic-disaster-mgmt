from enum import Enum
from typing import Optional
import os
from dotenv import load_dotenv

load_dotenv()


class DisasterType(str, Enum):
    FLOOD = "flood"
    EARTHQUAKE = "earthquake"
    FIRE = "fire"
    CYCLONE = "cyclone"
    TSUNAMI = "tsunami"
    LANDSLIDE = "landslide"
    AVALANCHE = "avalanche"
    STORM = "storm"  # severe weather: thunderstorm, heavy rain, snow, wind, fog
    VOLCANO = "volcano"
    HEATWAVE = "heatwave"
    DROUGHT = "drought"
    UNKNOWN = "unknown"


class Severity(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    CRITICAL = "critical"


SEVERITY_ORDER = {
    Severity.LOW: 1,
    Severity.MEDIUM: 2,
    Severity.HIGH: 3,
    Severity.CRITICAL: 4,
}

USGS_SEVERITY_MAP = {
    (0.0, 5.0): Severity.LOW,
    (5.0, 6.0): Severity.MEDIUM,
    (6.0, 7.0): Severity.HIGH,
    (7.0, 99.0): Severity.CRITICAL,
}

DISASTER_KEYWORDS = {
    DisasterType.FLOOD: ["flood", "flooding", "inundation", "deluge", "submerged"],
    DisasterType.EARTHQUAKE: ["earthquake", "quake", "tremor", "seismic", "magnitude"],
    DisasterType.FIRE: ["wildfire", "fire", "blaze", "burning", "inferno"],
    DisasterType.CYCLONE: ["cyclone", "hurricane", "typhoon", "storm surge"],
    DisasterType.TSUNAMI: ["tsunami", "tidal wave", "wave surge"],
    DisasterType.LANDSLIDE: ["landslide", "mudslide", "rockfall"],
    DisasterType.AVALANCHE: ["avalanche"],
    DisasterType.STORM: ["thunderstorm", "tornado", "blizzard", "hailstorm", "squall", "cloudburst"],
    DisasterType.VOLCANO: ["volcano", "volcanic", "eruption", "lava"],
    DisasterType.HEATWAVE: ["heatwave", "heat wave", "extreme heat"],
    DisasterType.DROUGHT: ["drought"],
}


# ── SOURCE RELIABILITY (V2) ──────────────────────────────────
# Never let a lower-tier source (e.g. a news article) silently override
# a higher-tier authoritative source (e.g. USGS) without explicit conflict
# handling. Tiers are ordered 1 (most authoritative) -> 4 (least).
class SourceTier(str, Enum):
    TIER1_AUTHORITATIVE = "tier1_authoritative"  # USGS, NWS, official gov agencies
    TIER2_OFFICIAL = "tier2_official"  # local authorities, scientific institutions
    TIER3_NEWS = "tier3_news"  # reputable news organizations
    TIER4_UNVERIFIED = "tier4_unverified"  # manual entry, unverified/open sources


# source key -> (tier, reliability score 0.0-1.0)
# Configurable: adjust scores/tiers here as trust in a source changes.
SOURCE_RELIABILITY: dict[str, tuple[SourceTier, float]] = {
    "usgs": (SourceTier.TIER1_AUTHORITATIVE, 0.95),
    "nws": (SourceTier.TIER1_AUTHORITATIVE, 0.95),
    "sachet": (SourceTier.TIER1_AUTHORITATIVE, 0.95),  # NDMA India, CAP alerts from SDMAs/IMD/CWC
    "gdacs": (SourceTier.TIER1_AUTHORITATIVE, 0.90),  # UN / European Commission
    "eonet": (SourceTier.TIER2_OFFICIAL, 0.80),  # NASA, curated from other agencies
    "newsapi": (SourceTier.TIER3_NEWS, 0.55),
    "manual": (SourceTier.TIER4_UNVERIFIED, 0.40),
}
DEFAULT_SOURCE_RELIABILITY: tuple[SourceTier, float] = (SourceTier.TIER4_UNVERIFIED, 0.40)


def get_source_reliability(source: str) -> tuple[SourceTier, float]:
    """
    Resolve (tier, reliability_score) for a source string.
    Source strings look like "usgs", "nws", "newsapi:reuters", "manual".
    Matches on the prefix before ":" so "newsapi:reuters" -> newsapi's tier.
    """
    key = source.split(":", 1)[0].lower().strip()
    return SOURCE_RELIABILITY.get(key, DEFAULT_SOURCE_RELIABILITY)


# ── INCIDENT LIFECYCLE (V2) ──────────────────────────────────
class IncidentStatus(str, Enum):
    DETECTED = "detected"
    VALIDATING = "validating"
    CONFIRMED = "confirmed"
    CONFLICTING = "conflicting"  # sources disagree and it wasn't auto-resolved
    DEVELOPING = "developing"
    ESCALATING = "escalating"
    STABILIZING = "stabilizing"
    RESOLVED = "resolved"
    CLOSED = "closed"


# Allowed forward transitions — a lightweight guard against arbitrary
# state jumps (e.g. DETECTED -> CLOSED skipping validation).
INCIDENT_STATUS_TRANSITIONS: dict[IncidentStatus, set[IncidentStatus]] = {
    IncidentStatus.DETECTED: {IncidentStatus.VALIDATING, IncidentStatus.CLOSED},
    IncidentStatus.VALIDATING: {
        IncidentStatus.CONFIRMED,
        IncidentStatus.CONFLICTING,
        IncidentStatus.CLOSED,
        IncidentStatus.DETECTED,
    },
    IncidentStatus.CONFLICTING: {
        IncidentStatus.VALIDATING,
        IncidentStatus.CONFIRMED,
        IncidentStatus.CLOSED,
    },
    IncidentStatus.CONFIRMED: {IncidentStatus.DEVELOPING, IncidentStatus.ESCALATING, IncidentStatus.STABILIZING},
    IncidentStatus.DEVELOPING: {IncidentStatus.ESCALATING, IncidentStatus.STABILIZING},
    IncidentStatus.ESCALATING: {IncidentStatus.STABILIZING, IncidentStatus.DEVELOPING},
    IncidentStatus.STABILIZING: {IncidentStatus.RESOLVED, IncidentStatus.ESCALATING},
    IncidentStatus.RESOLVED: {IncidentStatus.CLOSED, IncidentStatus.ESCALATING},
    IncidentStatus.CLOSED: set(),
}


# ── CONFIDENCE LEVELS (V2) ───────────────────────────────────
# Calibrated qualitative labels — never present a raw float as if it were
# a precise probability of correctness to a human reviewer.
class ConfidenceLevel(str, Enum):
    HIGH = "high"
    MODERATE = "moderate"
    LOW = "low"
    UNKNOWN = "unknown"


# ── GEOSPATIAL PROVENANCE (V2 Phase 5) ───────────────────────
# Tracks HOW an incident's coordinates were resolved — a source-provided
# epicenter (USGS) is far more trustworthy than a rough fallback-table
# city-center lookup, and the dashboard/map should say which one it is.
class LocationSource(str, Enum):
    SOURCE_PROVIDED = "source_provided"  # e.g. USGS epicenter, exact
    GEOCODED_LIVE = "geocoded_live"  # live Nominatim lookup
    GEOCODED_FALLBACK = "geocoded_fallback"  # static city-center table, coarse
    UNRESOLVED = "unresolved"  # no coordinates could be determined


LOCATION_SOURCE_CONFIDENCE: dict[LocationSource, ConfidenceLevel] = {
    LocationSource.SOURCE_PROVIDED: ConfidenceLevel.HIGH,
    LocationSource.GEOCODED_LIVE: ConfidenceLevel.MODERATE,
    LocationSource.GEOCODED_FALLBACK: ConfidenceLevel.LOW,
    LocationSource.UNRESOLVED: ConfidenceLevel.UNKNOWN,
}


def score_to_confidence_level(score: Optional[float]) -> ConfidenceLevel:
    """Map a 0.0-1.0 numeric confidence into a calibrated qualitative label."""
    if score is None:
        return ConfidenceLevel.UNKNOWN
    if score >= 0.8:
        return ConfidenceLevel.HIGH
    if score >= 0.6:
        return ConfidenceLevel.MODERATE
    return ConfidenceLevel.LOW

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
NEWS_API_KEY = os.getenv("NEWS_API_KEY")
WEATHER_API_KEY = os.getenv("WEATHER_API_KEY")
NEWS_API_BASE_URL = os.getenv("NEWS_API_BASE_URL", "https://newsapi.org/v2")
WEATHER_BASE_URL = os.getenv("WEATHER_API_BASE_URL", "https://api.openweathermap.org/data/2.5")
USGS_API_URL = os.getenv("USGS_API_URL", "https://earthquake.usgs.gov/fdsnws/event/1/query")
CHROMA_DB_PATH = os.getenv("CHROMA_DB_PATH", "./data/chroma_db")
# ── GROQ CONFIGURATION ───────────────────────────────────
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
# Groq retires models over time. The previous defaults
# (llama-3.1-8b-instant / llama-3.3-70b-versatile) were decommissioned and
# now return 404 model_not_found, which silently degraded every agent to
# its fallback path. Verified available and working with JSON mode against
# the live /v1/models catalogue — re-check there if these 404 in future.
GROQ_MODEL_FAST = os.getenv("GROQ_MODEL_FAST", "openai/gpt-oss-20b")
GROQ_MODEL_SMART = os.getenv("GROQ_MODEL_SMART", "openai/gpt-oss-120b")

MODEL_FAST = os.getenv("OPENAI_MODEL_FAST", "gpt-4o-mini")
MODEL_SMART = os.getenv("OPENAI_MODEL_SMART", "gpt-4o")

MAX_RETRIES = 3
RETRY_BASE_DELAY = 1.0
# Reasoning tokens count against this budget on gpt-oss models, so 1000
# regularly truncated the JSON.
MAX_TOKENS = 2500
TEMPERATURE = 0.1

# ── TIMEOUTS (V2 Phase 6) ─────────────────────────────────────
# No external dependency should be able to hang the pipeline indefinitely.
LLM_TIMEOUT_SECONDS = float(os.getenv("LLM_TIMEOUT_SECONDS", "30"))
HTTP_FETCH_TIMEOUT_SECONDS = float(os.getenv("HTTP_FETCH_TIMEOUT_SECONDS", "15"))

# ── API SECURITY (V2 Phase 8) ─────────────────────────────────
# All optional / backward-compatible: unset by default so a local or
# demo deployment keeps working exactly as before. Set these to lock
# down a real deployment.
ADMS_API_KEY = os.getenv("ADMS_API_KEY") or None
_cors_env = os.getenv("CORS_ALLOWED_ORIGINS", "").strip()
# Unset = same-origin only. The web app is served by this API and the
# Streamlit demo calls it server-side, so neither needs CORS. A "*" default
# let any website the operator visited drive an unauthenticated local API.
CORS_ALLOWED_ORIGINS = [o.strip() for o in _cors_env.split(",") if o.strip()]
RATE_LIMIT_PER_MINUTE = int(os.getenv("RATE_LIMIT_PER_MINUTE", "20"))

# ── LIVE FEED + STORAGE (V3) ──────────────────────────────────
HTTP_USER_AGENT = "adms-disaster-support/3.0"
ADMS_DB_PATH = os.getenv("ADMS_DB_PATH", "./data/adms.sqlite3")
FEED_ENABLED = os.getenv("FEED_ENABLED", "1") not in ("0", "false", "False")
FEED_INTERVAL_SECONDS = max(60, int(os.getenv("FEED_INTERVAL_SECONDS", "300")))
