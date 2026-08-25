from datetime import datetime, timezone

from config.constants import Severity
from config.schemas import IncidentReport, SummaryResult
from tools.severity_engine import reconcile_severity


def _make_inc(source: str, severity: str) -> IncidentReport:
    inc = IncidentReport(
        id="SEV001",
        title="Test incident",
        source=source,
        location="Chennai",
        disaster_type="earthquake",
        severity=severity,
        timestamp=datetime.now(timezone.utc),
        raw_text="Magnitude 6.5 earthquake",
    )
    inc.apply_source_reliability()
    return inc


class TestReconcileSeverity:
    def test_no_ai_assessment_keeps_source_severity(self):
        inc = _make_inc("usgs", "high")
        result = reconcile_severity(inc, None)
        assert result.final_severity == Severity.HIGH
        assert result.severity_source == "source-derived"

    def test_authoritative_source_cannot_be_silently_downgraded(self):
        """An LLM must never quietly pull an authoritative severity down."""
        inc = _make_inc("usgs", "high")
        summary = SummaryResult(incident_id=inc.id, summary="x", immediate_risk=Severity.LOW)
        result = reconcile_severity(inc, summary)
        assert result.final_severity == Severity.HIGH
        assert result.severity_source == "conflict-authoritative-kept"
        assert result.notes  # must explain why

    def test_authoritative_source_can_be_escalated_by_ai(self):
        inc = _make_inc("nws", "medium")
        summary = SummaryResult(incident_id=inc.id, summary="x", immediate_risk=Severity.CRITICAL)
        result = reconcile_severity(inc, summary)
        assert result.final_severity == Severity.CRITICAL
        assert result.severity_source == "ai-refined"

    def test_heuristic_source_downgrade_still_kept_conservative(self):
        """News-derived severity is only a keyword heuristic, but we still
        never let the AI silently reduce it — the higher value wins."""
        inc = _make_inc("newsapi:reuters", "high")
        summary = SummaryResult(incident_id=inc.id, summary="x", immediate_risk=Severity.LOW)
        result = reconcile_severity(inc, summary)
        assert result.final_severity == Severity.HIGH
        assert result.severity_source == "ai-refined"

    def test_agreement_is_source_derived_for_tier1(self):
        inc = _make_inc("usgs", "critical")
        summary = SummaryResult(incident_id=inc.id, summary="x", immediate_risk=Severity.CRITICAL)
        result = reconcile_severity(inc, summary)
        assert result.final_severity == Severity.CRITICAL
        assert result.severity_source == "source-derived"
