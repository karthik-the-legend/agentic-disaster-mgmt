from pydantic import BaseModel, Field
from datetime import datetime, timezone
from typing import Optional
import uuid

from config.constants import (
    DisasterType,
    Severity,
    IncidentStatus,
    SourceTier,
    ConfidenceLevel,
    LocationSource,
    get_source_reliability,
)


def generate_id() -> str:
    return str(uuid.uuid4())[:8]


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class TimelineEvent(BaseModel):
    """One entry in an incident's audit-visible timeline."""

    event: str
    timestamp: datetime = Field(default_factory=_utcnow)
    detail: str = ""


class IncidentReport(BaseModel):
    id: str = Field(default_factory=generate_id)
    title: str
    source: str
    location: str
    lat: Optional[float] = None
    lon: Optional[float] = None
    disaster_type: DisasterType = DisasterType.UNKNOWN
    severity: Severity = Severity.MEDIUM
    timestamp: datetime = Field(default_factory=_utcnow)
    raw_text: str = ""
    processed: bool = False

    # ── Provenance / reliability (V2) ────────────────────────
    # `source` remains the primary origin identifier (e.g. "usgs", "newsapi:reuters").
    # `sources` accumulates additional corroborating sources once dedup/correlation
    # (Phase 2) merges reports of the same underlying event.
    sources: list[str] = Field(default_factory=list)
    source_tier: Optional[SourceTier] = None
    source_reliability: Optional[float] = None
    ingested_timestamp: datetime = Field(default_factory=_utcnow)
    updated_timestamp: Optional[datetime] = None
    status: IncidentStatus = IncidentStatus.DETECTED
    human_verified: bool = False

    # ── Deduplication / correlation (V2 Phase 2) ─────────────
    # IDs of other IncidentReports that were determined to describe the
    # same underlying event and were merged into this one.
    correlated_incident_ids: list[str] = Field(default_factory=list)
    timeline: list[TimelineEvent] = Field(default_factory=list)
    has_source_conflict: bool = False
    location_source: LocationSource = LocationSource.UNRESOLVED

    # ── Live-feed detail (V3) ────────────────────────────────
    country_code: Optional[str] = None  # ISO 3166-1 alpha-2, where known
    source_url: Optional[str] = None  # the issuing agency's own page
    expires: Optional[datetime] = None
    state: Optional[str] = None  # Indian state or union territory of the centre point
    # The agency's own severity wording and issue time, where it gives them.
    source_severity: Optional[str] = None
    issued_at: Optional[datetime] = None
    # Facts the source published as numbers (magnitude, depth_km, area_km2 ...)
    metrics: dict[str, float] = Field(default_factory=dict)
    # The area polygon drawn by the issuing agency, if it published one.
    official_area_geojson: Optional[dict] = None

    model_config = {"use_enum_values": True}

    def has_coordinates(self) -> bool:
        return self.lat is not None and self.lon is not None

    def apply_source_reliability(self) -> None:
        """Resolve and populate source_tier/source_reliability from `source`."""
        tier, score = get_source_reliability(self.source)
        self.source_tier = tier
        self.source_reliability = score
        if self.source not in self.sources:
            self.sources = [*self.sources, self.source]

    def add_timeline_event(self, event: str, detail: str = "") -> None:
        """Append a timeline entry and bump updated_timestamp."""
        self.timeline = [*self.timeline, TimelineEvent(event=event, detail=detail)]
        self.updated_timestamp = _utcnow()


class SummaryResult(BaseModel):
    incident_id: str
    summary: str
    key_facts: list[str] = []
    immediate_risk: Severity
    affected_population_estimate: Optional[str] = None
    location_refined: Optional[str] = None
    casualties_mentioned: Optional[str] = None
    immediate_action: Optional[str] = None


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
    # "ai" = LLM recommendation; "baseline" = fixed planning table used when
    # the model is unavailable. The UI must never present one as the other.
    origin: str = "ai"


class PopulationEstimate(BaseModel):
    """
    Estimated population within an impact zone: the sum of the GeoNames
    towns and cities whose centre falls inside it. Not census-quality, and it
    misses scattered rural population, so confidence must ship alongside it.
    """

    estimated_population: int
    method: str = "sum_of_places_in_zone"
    confidence: ConfidenceLevel = ConfidenceLevel.LOW
    error_margin_pct: float = 40.0
    data_source: str = "GeoNames populated places (not census data; excludes scattered rural population)"
    places_counted: int = 0
    largest_places: list[dict] = []


class SeverityAssessment(BaseModel):
    """
    Reconciled severity: never lets an AI-inferred severity silently
    downgrade a severity derived from a tier-1 authoritative source
    (USGS magnitude table, NWS alert level, etc).
    """

    final_severity: Severity
    source_derived_severity: Severity
    ai_inferred_severity: Optional[Severity] = None
    severity_source: str = "source-derived"  # "source-derived" | "ai-refined" | "conflict-authoritative-kept"
    notes: list[str] = []


class ConfidenceBreakdown(BaseModel):
    """
    Separate confidence per dimension — never collapse these into one
    misleading universal score.
    """

    source_confidence: ConfidenceLevel = ConfidenceLevel.UNKNOWN
    classification_confidence: ConfidenceLevel = ConfidenceLevel.UNKNOWN
    geospatial_confidence: ConfidenceLevel = ConfidenceLevel.UNKNOWN
    population_confidence: ConfidenceLevel = ConfidenceLevel.UNKNOWN
    resource_confidence: ConfidenceLevel = ConfidenceLevel.UNKNOWN


class GeospatialProvenance(BaseModel):
    """
    Explains HOW an impact zone was derived, so it's never confused with
    an official hazard boundary. See tools/zone_mapper.py / geo_utils.py —
    every zone in this system is a geometric approximation (circle or
    wind-adjusted ellipse), never a scientifically validated hazard model,
    unless is_official_boundary is explicitly True (nothing in this
    codebase currently sources an official boundary).
    """

    method: str
    radius_km: float
    shape: str
    is_official_boundary: bool = False
    location_source: LocationSource = LocationSource.UNRESOLVED
    confidence: ConfidenceLevel = ConfidenceLevel.UNKNOWN


class VulnerabilityAssessment(BaseModel):
    """
    Population vulnerability reporting, kept strictly honest: this system
    has no census, age-distribution, or care-facility registry data
    source integrated — only hospital/NDRF-base locations from OSM.
    Fabricating elderly/children percentages or vulnerability scores with
    no data behind them would violate the core "never fabricate" rule, so
    this reports only what's actually derivable and explicitly labels the
    rest unavailable rather than inventing plausible-looking numbers.
    """

    nearby_hospitals: int = 0
    nearby_ndrf_bases: int = 0
    demographic_data_available: bool = False
    demographic_data_status: str = (
        "UNAVAILABLE — no census or demographic dataset is integrated in this system"
    )
    notes: list[str] = []


class AgentExecutionRecord(BaseModel):
    """
    Per-agent observability: one entry per agent invocation in a pipeline
    run. Enables answering "why did this take so long" / "which model
    produced this" after the fact, not just in transient log lines.
    """

    agent: str
    model: Optional[str] = None
    duration_s: Optional[float] = None
    success: bool = True
    error: Optional[str] = None


class RAGCitation(BaseModel):
    """
    Traceable reference to one piece of retrieved evidence used (or
    considered) for a recommendation. Never fabricate a citation — this
    model is only ever built from an actual ChromaDB retrieval result.
    """

    incident_id: str
    source: str
    source_tier: Optional[SourceTier] = None
    similarity: float = 0.0
    snippet: str = ""


class ClaimValidationResult(BaseModel):
    """
    Deterministic check that numeric claims in AI-generated text (casualty
    counts, people-affected figures, etc.) actually appear in the source
    material — never trust an LLM's numbers by default. This is a coarse,
    conservative check (number-matching, not full semantic grounding) and
    will not catch every hallucination, but it catches the common case of
    an invented figure with no basis in the source text.
    """

    supported: bool = True
    unsupported_numbers: list[str] = []
    checked_fields: list[str] = []


class HumanReviewRecord(BaseModel):
    incident_id: str
    reasons: list[str] = []
    status: str = "PENDING"  # PENDING | APPROVED | REJECTED
    reviewer: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    decision: Optional[str] = None
    notes: str = ""
    edited: list[str] = []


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
    impact_zone_is_estimate: bool = True
    geospatial_provenance: Optional[GeospatialProvenance] = None
    map_html: Optional[str] = None
    nearby_resources: list[dict] = []
    weather: Optional["WeatherContext"] = None
    pipeline_start: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    pipeline_duration_seconds: Optional[float] = None
    ai_disclaimer: str = (
        "AI-generated suggestions. " "Human verification required before deployment."
    )

    # ── Safety / uncertainty surface (V2) ────────────────────
    population_estimate: Optional[PopulationEstimate] = None
    severity_assessment: Optional[SeverityAssessment] = None
    confidence: ConfidenceBreakdown = Field(default_factory=ConfidenceBreakdown)
    requires_human_review: bool = False
    review_reasons: list[str] = []
    claim_validation: Optional[ClaimValidationResult] = None

    # ── RAG evidence (V2 Phase 4) ─────────────────────────────
    rag_citations: list[RAGCitation] = []
    rag_confidence: ConfidenceLevel = ConfidenceLevel.UNKNOWN

    # ── Vulnerability layer (V2 Phase 5) ──────────────────────
    vulnerability: Optional[VulnerabilityAssessment] = None

    # ── Plugin interface (V2 Phase 6) ─────────────────────────
    plugin_aftereffects: list[str] = []
    plugin_validation_warnings: list[str] = []

    # ── Observability (V2 Phase 6) ────────────────────────────
    agent_executions: list[AgentExecutionRecord] = []

    # ── Alert safety gate (V2 Phase 3) ────────────────────────
    # broadcast_ready is a documented, inspectable fact, not just an
    # absent feature: this pipeline has no public-broadcast integration,
    # and broadcast_ready structurally cannot become True until a human
    # has explicitly verified the incident (incident.human_verified).
    broadcast_ready: bool = False
    broadcast_blockers: list[str] = []

    # ── Review outcome (V3) ───────────────────────────────────
    review: Optional[HumanReviewRecord] = None
    # Per language: sms, social, "back" (the read-back, per message) and "problems".
    translations: dict[str, dict[str, str | dict | list]] = {}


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


class WeatherContext(BaseModel):
    """Real-time weather at incident location for agent prompt injection."""

    temperature_c: float = 25.0
    wind_speed_kmh: float = 0.0
    wind_direction_deg: float = 0.0
    rainfall_1h_mm: float = 0.0
    rainfall_3h_mm: float = 0.0
    humidity_pct: float = 60.0
    visibility_km: float = 10.0
    condition: str = "Unknown"
    location_name: str = "Unknown"
    fetched_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    def to_prompt_string(self) -> str:
        warnings = []
        if self.wind_speed_kmh > 45:
            warnings.append(f"HIGH WINDS ({self.wind_speed_kmh:.0f}km/h) — helicopter ops not safe")
        if self.rainfall_1h_mm > 20:
            warnings.append(
                f"HEAVY RAIN ({self.rainfall_1h_mm:.1f}mm/hr) — road access may be blocked"
            )
        if self.humidity_pct < 20:
            warnings.append(
                f"VERY LOW HUMIDITY ({self.humidity_pct:.0f}%) — extreme fire spread risk"
            )
        if self.visibility_km < 1:
            warnings.append(f"POOR VISIBILITY ({self.visibility_km:.1f}km) — aerial ops impossible")

        wind_dir_name = self._deg_to_compass(self.wind_direction_deg)
        base = (
            f"Weather at {self.location_name}: {self.condition} | "
            f"Temp {self.temperature_c:.0f}C | "
            f"Wind {self.wind_speed_kmh:.0f}km/h from {wind_dir_name} | "
            f"Rain(1h) {self.rainfall_1h_mm:.1f}mm | "
            f"Humidity {self.humidity_pct:.0f}% | "
            f"Visibility {self.visibility_km:.1f}km"
        )
        if warnings:
            base += "\nWEATHER WARNINGS:\n" + "\n".join(f"  - {w}" for w in warnings)
        return base

    def _deg_to_compass(self, deg: float) -> str:
        dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
        return dirs[round(deg / 45) % 8]

    def is_stale(self, max_age_minutes: int = 30) -> bool:
        age = (datetime.now(timezone.utc) - self.fetched_at).total_seconds() / 60
        return age > max_age_minutes


# AlertPackage.weather refers to a class defined below it.
AlertPackage.model_rebuild()
