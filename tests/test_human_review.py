from datetime import datetime, timezone

from config.constants import DisasterType, Severity
from config.schemas import (
    ClassificationResult,
    IncidentReport,
    PopulationEstimate,
    SeverityAssessment,
)
from tools.human_review import evaluate_review_requirement


def _make_inc(source: str = "usgs", lat=13.08, lon=80.27) -> IncidentReport:
    inc = IncidentReport(
        id="HR001",
        title="Test incident",
        source=source,
        location="Chennai",
        lat=lat,
        lon=lon,
        disaster_type="earthquake",
        severity="high",
        timestamp=datetime.now(timezone.utc),
        raw_text="Magnitude 6.5 earthquake",
    )
    inc.apply_source_reliability()
    return inc


def _make_severity(final=Severity.HIGH, source="source-derived") -> SeverityAssessment:
    return SeverityAssessment(
        final_severity=final,
        source_derived_severity=final,
        severity_source=source,
    )


class TestEvaluateReviewRequirement:
    def test_high_confidence_low_severity_confirmed_source_needs_no_review(self):
        inc = _make_inc()
        inc.severity = "low"
        classification = ClassificationResult(
            incident_id=inc.id, primary_type=DisasterType.EARTHQUAKE, confidence=0.95
        )
        severity = _make_severity(final=Severity.LOW)
        review = evaluate_review_requirement(inc, classification, severity, None)
        assert review.reasons == []
        assert review.status == "NOT_REQUIRED"

    def test_low_classification_confidence_triggers_review(self):
        inc = _make_inc()
        classification = ClassificationResult(
            incident_id=inc.id, primary_type=DisasterType.EARTHQUAKE, confidence=0.4
        )
        review = evaluate_review_requirement(inc, classification, _make_severity(), None)
        assert "LOW_CLASSIFICATION_CONFIDENCE" in review.reasons

    def test_compound_event_triggers_review(self):
        inc = _make_inc()
        classification = ClassificationResult(
            incident_id=inc.id,
            primary_type=DisasterType.EARTHQUAKE,
            secondary_type=DisasterType.TSUNAMI,
            confidence=0.95,
        )
        review = evaluate_review_requirement(inc, classification, _make_severity(), None)
        assert "COMPOUND_EVENT" in review.reasons

    def test_severity_conflict_triggers_review(self):
        inc = _make_inc()
        severity = _make_severity(final=Severity.HIGH, source="conflict-authoritative-kept")
        review = evaluate_review_requirement(inc, None, severity, None)
        assert "SOURCE_CONFLICT_SEVERITY" in review.reasons

    def test_low_reliability_source_with_high_severity_triggers_review(self):
        inc = _make_inc(source="manual")
        severity = _make_severity(final=Severity.CRITICAL)
        review = evaluate_review_requirement(inc, None, severity, None)
        assert "LOW_RELIABILITY_SOURCE_HIGH_SEVERITY" in review.reasons

    def test_high_population_impact_triggers_review(self):
        inc = _make_inc()
        pop = PopulationEstimate(estimated_population=120_000)
        review = evaluate_review_requirement(inc, None, _make_severity(), pop)
        assert "HIGH_ESTIMATED_POPULATION_IMPACT" in review.reasons

    def test_missing_coordinates_triggers_review(self):
        inc = _make_inc(lat=None, lon=None)
        review = evaluate_review_requirement(inc, None, None, None)
        assert "UNCERTAIN_GEOSPATIAL_LOCATION" in review.reasons
