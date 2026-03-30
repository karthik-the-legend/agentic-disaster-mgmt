from enum import Enum
import os
from dotenv import load_dotenv

load_dotenv()

class DisasterType(str, Enum):
    FLOOD      = "flood"
    EARTHQUAKE = "earthquake"
    FIRE       = "fire"
    CYCLONE    = "cyclone"
    TSUNAMI    = "tsunami"
    LANDSLIDE  = "landslide"
    UNKNOWN    = "unknown"

class Severity(str, Enum):
    LOW      = "low"
    MEDIUM   = "medium"
    HIGH     = "high"
    CRITICAL = "critical"

SEVERITY_ORDER = {
    Severity.LOW: 1,
    Severity.MEDIUM: 2,
    Severity.HIGH: 3,
    Severity.CRITICAL: 4,
}

USGS_SEVERITY_MAP = {
    (0.0, 5.0):  Severity.LOW,
    (5.0, 6.0):  Severity.MEDIUM,
    (6.0, 7.0):  Severity.HIGH,
    (7.0, 99.0): Severity.CRITICAL,
}

DISASTER_KEYWORDS = {
    DisasterType.FLOOD:      ["flood", "flooding", "inundation", "deluge", "submerged"],
    DisasterType.EARTHQUAKE: ["earthquake", "quake", "tremor", "seismic", "magnitude"],
    DisasterType.FIRE:       ["wildfire", "fire", "blaze", "burning", "inferno"],
    DisasterType.CYCLONE:    ["cyclone", "hurricane", "typhoon", "storm surge"],
    DisasterType.TSUNAMI:    ["tsunami", "tidal wave", "wave surge"],
    DisasterType.LANDSLIDE:  ["landslide", "mudslide", "rockfall"],
}

OPENAI_API_KEY     = os.getenv("OPENAI_API_KEY")
NEWS_API_KEY       = os.getenv("NEWS_API_KEY")
WEATHER_API_KEY    = os.getenv("WEATHER_API_KEY")
NEWS_API_BASE_URL  = os.getenv("NEWS_API_BASE_URL", "https://newsapi.org/v2")
WEATHER_BASE_URL   = os.getenv("WEATHER_API_BASE_URL", "https://api.openweathermap.org/data/2.5")
USGS_API_URL       = os.getenv("USGS_API_URL", "https://earthquake.usgs.gov/fdsnws/event/1/query")
CHROMA_DB_PATH     = os.getenv("CHROMA_DB_PATH", "./data/chroma_db")
# ── GROQ CONFIGURATION ───────────────────────────────────
GROQ_API_KEY     = os.getenv("GROQ_API_KEY")
GROQ_MODEL_FAST  = os.getenv("GROQ_MODEL_FAST", "llama-3.1-8b-instant")
GROQ_MODEL_SMART = os.getenv("GROQ_MODEL_SMART", "llama-3.3-70b-versatile")

MODEL_FAST   = os.getenv("OPENAI_MODEL_FAST", "gpt-4o-mini")
MODEL_SMART  = os.getenv("OPENAI_MODEL_SMART", "gpt-4o")

MAX_RETRIES      = 3
RETRY_BASE_DELAY = 1.0
MAX_TOKENS       = 1000
TEMPERATURE      = 0.1