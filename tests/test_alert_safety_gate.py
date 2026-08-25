from datetime import datetime, timezone

from config.schemas import AlertPackage, ClaimValidationResult, IncidentReport
from tools.alert_safety_gate import evaluate_broadcast_readiness


def _inc(**overrides) -> IncidentReport:
    defaults = dict(
        id="AS001", title="Test", source="usgs", location="Chennai",
        disaster_type="earthquake", severity="high",
        timestamp=datetime.now(timezone.utc), raw_text="test",
    )
    defaults.update(overrides)
    return IncidentReport(**defaults)


def _pkg(incident, **overrides) -> AlertPackage:
    defaults = dict(incident_id=incident.id, incident=incident, alert_sms="short alert")
    defaults.update(overrides)
    return AlertPackage(**defaults)


class TestEvaluateBroadcastReadiness:
    def test_never_broadcast_ready_without_explicit_human_verification(self):
        """Even a perfectly clean incident can't become broadcast_ready
        until a human explicitly verifies it — that's the whole point."""
        inc = _inc(human_verified=False)
        pkg = _pkg(inc, requires_human_review=False)
        ready, blockers = evaluate_broadcast_readiness(pkg, inc)
        assert ready is False
        assert "NOT_HUMAN_VERIFIED" in blockers

    def test_human_verified_and_clean_is_broadcast_ready(self):
        inc = _inc(human_verified=True)
        pkg = _pkg(inc, requires_human_review=False)
        ready, blockers = evaluate_broadcast_readiness(pkg, inc)
        assert ready is True
        assert blockers == []

    def test_requires_review_blocks_broadcast(self):
        inc = _inc(human_verified=True)
        pkg = _pkg(inc, requires_human_review=True)
        ready, blockers = evaluate_broadcast_readiness(pkg, inc)
        assert ready is False
        assert "REQUIRES_HUMAN_REVIEW" in blockers

    def test_source_conflict_blocks_broadcast(self):
        inc = _inc(human_verified=True, has_source_conflict=True)
        pkg = _pkg(inc, requires_human_review=False)
        ready, blockers = evaluate_broadcast_readiness(pkg, inc)
        assert ready is False
        assert "UNRESOLVED_SOURCE_CONFLICT" in blockers

    def test_unsupported_claims_block_broadcast(self):
        inc = _inc(human_verified=True)
        pkg = _pkg(
            inc, requires_human_review=False,
            claim_validation=ClaimValidationResult(supported=False, unsupported_numbers=["999"]),
        )
        ready, blockers = evaluate_broadcast_readiness(pkg, inc)
        assert ready is False
        assert "UNSUPPORTED_NUMERIC_CLAIMS" in blockers

    def test_oversized_sms_blocks_broadcast(self):
        inc = _inc(human_verified=True)
        pkg = _pkg(inc, requires_human_review=False, alert_sms="x" * 200)
        ready, blockers = evaluate_broadcast_readiness(pkg, inc)
        assert ready is False
        assert "SMS_OVER_CHARACTER_LIMIT" in blockers
