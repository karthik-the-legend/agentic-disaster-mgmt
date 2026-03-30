from pydantic import BaseModel, Field
from datetime import datetime, timezone
from typing import Optional
import uuid

from config.constants import DisasterType, Severity


def generate_id() -> str:
    return str(uuid.uuid4())[:8]


class IncidentReport(BaseModel):
    id: str = Field(default_factory=generate_id)
    title: str
    source: str
    location: str
    lat: Optional[float] = None
    lon: Optional[float] = None
    disaster_type: DisasterType = DisasterType.UNKNOWN
    severity: Severity = Severity.MEDIUM
    timestamp: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )
    raw_text: str = ""
    processed: bool = False

    class Config:
        use_enum_values = True

    def has_coordinates(self) -> bool:
        return self.lat is not None and self.lon is not None


class SummaryResult(BaseModel):
    incident_id: str
    summary: str
    key_facts: list[str] = []
    immediate_risk: Severity
    affected_population_estimate: Optional[str] = None


class ClassificationResult(BaseModel):
    incident_id: str
    primary_type: DisasterType
    secondary_type: Optional[DisasterType] = None
    confidence: float = Field(ge=0.0, le=1.0)
    needs_human_review: bool = False


class ResourceRecommendation(BaseModel):
    resource_type: str
    quantity: int
    priority: int
    deploy_radius_km: float
    reasoning: str


class AlertPackage(BaseModel):
    incident_id: str
    incident: IncidentReport
    summary: Optional[SummaryResult] = None
    classification: Optional[ClassificationResult] = None
    resources: list[ResourceRecommendation] = []
    alert_sms: str = ""
    alert_social: str = ""
    alert_official: str = ""
    affected_radius_km: float = 10.0
    impact_zone_geojson: Optional[dict] = None
    map_html: Optional[str] = None
    pipeline_start: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )
    pipeline_duration_seconds: Optional[float] = None
    ai_disclaimer: str = (
        "AI-generated suggestions. "
        "Human verification required before deployment."
    )


# ── NEW MODELS ADDED DAY 6 ────────────────────────────────

class RawNewsItem(BaseModel):
    """Raw article directly from NewsAPI. Normalizer converts this -> IncidentReport."""
    url: str
    url_hash: str = ""
    title: str
    description: Optional[str] = None
    content: Optional[str] = None
    source_name: str = "unknown"
    published_at: datetime
    relevance_score: float = 0.0

    @property
    def full_text(self) -> str:
        parts = [self.title]
        if self.description:
            parts.append(self.description)
        return " ".join(parts).lower()


class RawUSGSEvent(BaseModel):
    """Raw earthquake event from USGS GeoJSON API."""
    usgs_id: str
    magnitude: float
    place: str
    lat: float
    lon: float
    depth_km: float
    time_utc: datetime
    tsunami_risk: bool = False
    detail_url: str = ""