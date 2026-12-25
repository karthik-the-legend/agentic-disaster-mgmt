"""
tools/human_review.py — deterministic human-review gate.

Decides whether an incident's AI-generated outputs require human review
before being treated as anything more than a draft. This is pure rule
evaluation — no LLM call — so it is reproducible and auditable.
"""

from config.constants import Severity, SourceTier, get_source_reliability
from config.schemas import (
    ClaimValidationResult,
    ClassificationResult,
    HumanReviewRecord,
    IncidentReport,
    PopulationEstimate,
    SeverityAssessment,
)

CLASSIFICATION_CONFIDENCE_THRESHOLD = 0.7
HIGH_IMPACT_SEVERITIES = {Severity.HIGH, Severity.CRITICAL}


def evaluate_review_requirement(
    incident: IncidentReport,
    classification: ClassificationResult | None,
    severity_assessment: SeverityAssessment | None,
    population_estimate: PopulationEstimate | None = None,
    claim_validation: ClaimValidationResult | None = None,
    plugin_validation_warnings: list[str] | None = None,
) -> HumanReviewRecord:
    """
    Determine whether an incident's outputs require human review, and why.
    Never silently proceeds on a case that trips one of these triggers —
    always returns the concrete reasons so the dashboard can explain "why".
    """
    reasons: list[str] = []

    if classification is None:
        reasons.append("CLASSIFICATION_UNAVAILABLE")
    elif classification.confidence < CLASSIFICATION_CONFIDENCE_THRESHOLD:
        reasons.append("LOW_CLASSIFICATION_CONFIDENCE")

    if classification is not None and classification.secondary_type is not None:
        reasons.append("COMPOUND_EVENT")

    if severity_assessment is not None:
        if severity_assessment.severity_source == "conflict-authoritative-kept":
            reasons.append("SOURCE_CONFLICT_SEVERITY")
        if severity_assessment.final_severity in HIGH_IMPACT_SEVERITIES:
            reasons.append("HIGH_SEVERITY_INCIDENT")

    tier, _ = get_source_reliability(incident.source)
    if tier in (SourceTier.TIER3_NEWS, SourceTier.TIER4_UNVERIFIED):
        if severity_assessment is not None and severity_assessment.final_severity in HIGH_IMPACT_SEVERITIES:
            reasons.append("LOW_RELIABILITY_SOURCE_HIGH_SEVERITY")
        elif tier == SourceTier.TIER4_UNVERIFIED:
            reasons.append("UNVERIFIED_REPORT")

    if population_estimate is not None and population_estimate.estimated_population >= 50_000:
        reasons.append("HIGH_ESTIMATED_POPULATION_IMPACT")

    if not incident.has_coordinates():
        reasons.append("UNCERTAIN_GEOSPATIAL_LOCATION")

    if incident.has_source_conflict:
        reasons.append("UNRESOLVED_SOURCE_DISAGREEMENT")

    if claim_validation is not None and not claim_validation.supported:
        reasons.append("UNSUPPORTED_NUMERIC_CLAIMS")

    if plugin_validation_warnings:
        reasons.append("PLUGIN_VALIDATION_WARNING")

    return HumanReviewRecord(
        incident_id=incident.id,
        reasons=reasons,
        status="PENDING" if reasons else "NOT_REQUIRED",
    )
