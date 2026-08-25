from datetime import datetime, timezone

from config.schemas import IncidentReport, PopulationEstimate, SummaryResult
from tools.claim_validator import validate_summary_claims


def _inc(raw_text: str) -> IncidentReport:
    return IncidentReport(
        id="CV001", title="Test", source="usgs", location="Chennai",
        disaster_type="earthquake", severity="high",
        timestamp=datetime.now(timezone.utc), raw_text=raw_text,
    )


def _summary(text: str, facts: list[str] = None) -> SummaryResult:
    return SummaryResult(
        incident_id="CV001", summary=text, key_facts=facts or [], immediate_risk="high"
    )


class TestValidateSummaryClaims:
    def test_no_summary_is_trivially_supported(self):
        result = validate_summary_claims(None, _inc("test"))
        assert result.supported is True

    def test_number_present_in_source_is_supported(self):
        inc = _inc("50,000 people displaced by flooding in Kerala")
        summary = _summary("Flooding displaced 50,000 people.")
        result = validate_summary_claims(summary, inc)
        assert result.supported is True
        assert result.unsupported_numbers == []

    def test_invented_number_not_in_source_is_flagged(self):
        """The classic hallucination case: LLM states a casualty figure
        with no basis in the source text at all."""
        inc = _inc("Earthquake reported near Chennai, damage assessment ongoing")
        summary = _summary("The earthquake killed 250 people and injured 1,000 more.")
        result = validate_summary_claims(summary, inc)
        assert result.supported is False
        assert "250" in result.unsupported_numbers
        assert "1,000" in result.unsupported_numbers

    def test_small_numbers_are_not_flagged_as_claims(self):
        """Small counts (e.g. '3 hospitals') are structural, not the kind
        of high-stakes figure this check is meant to catch."""
        inc = _inc("Earthquake near Chennai")
        summary = _summary("5 buildings were affected near the epicenter.")
        result = validate_summary_claims(summary, inc)
        assert result.supported is True

    def test_number_matching_the_population_estimate_is_supported(self):
        """A number the system itself computed and labeled as an estimate
        is fine to reference — it's already tagged with a confidence and
        error margin, not presented as verified fact."""
        inc = _inc("Earthquake near Chennai, no casualty figures available yet")
        summary = _summary("An estimated 82,000 people may be affected.")
        pop = PopulationEstimate(estimated_population=82000)
        result = validate_summary_claims(summary, inc, population_estimate=pop)
        assert result.supported is True

    def test_key_facts_are_also_checked(self):
        inc = _inc("Earthquake near Chennai")
        summary = _summary("Damage assessment ongoing.", facts=["999999 casualties reported"])
        result = validate_summary_claims(summary, inc)
        assert result.supported is False
        assert "999999" in result.unsupported_numbers
