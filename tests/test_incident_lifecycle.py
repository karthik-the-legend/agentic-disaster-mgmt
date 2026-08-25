from datetime import datetime, timezone

from config.constants import IncidentStatus
from config.schemas import IncidentReport
from tools.incident_lifecycle import (
    InvalidStatusTransition,
    confirm_from_corroboration,
    transition_status,
)


def _inc(source="usgs", status=IncidentStatus.DETECTED) -> IncidentReport:
    inc = IncidentReport(
        id="LC001", title="Test", source=source, location="Chennai",
        disaster_type="earthquake", severity="high",
        timestamp=datetime.now(timezone.utc), raw_text="test",
        status=status,
    )
    inc.apply_source_reliability()
    return inc


class TestTransitionStatus:
    def test_valid_transition_succeeds(self):
        inc = _inc(status=IncidentStatus.DETECTED)
        transition_status(inc, IncidentStatus.VALIDATING)
        assert inc.status == IncidentStatus.VALIDATING.value

    def test_invalid_transition_raises(self):
        inc = _inc(status=IncidentStatus.DETECTED)
        try:
            transition_status(inc, IncidentStatus.RESOLVED)
            assert False, "expected InvalidStatusTransition"
        except InvalidStatusTransition:
            pass

    def test_transition_records_timeline_event(self):
        inc = _inc(status=IncidentStatus.DETECTED)
        transition_status(inc, IncidentStatus.VALIDATING, reason="test reason")
        assert any(e.event == "status_changed" for e in inc.timeline)
        assert any("test reason" in e.detail for e in inc.timeline)

    def test_same_status_is_a_noop_not_an_error(self):
        inc = _inc(status=IncidentStatus.DETECTED)
        transition_status(inc, IncidentStatus.DETECTED)
        assert inc.status == IncidentStatus.DETECTED.value

    def test_closed_has_no_outgoing_transitions(self):
        inc = _inc(status=IncidentStatus.CLOSED)
        try:
            transition_status(inc, IncidentStatus.VALIDATING)
            assert False, "expected InvalidStatusTransition"
        except InvalidStatusTransition:
            pass


class TestConfirmFromCorroboration:
    def test_authoritative_source_confirms_alone(self):
        inc = _inc(source="usgs", status=IncidentStatus.DETECTED)
        confirm_from_corroboration(inc, source_count=1)
        assert inc.status == IncidentStatus.CONFIRMED.value

    def test_single_low_tier_source_stays_detected(self):
        inc = _inc(source="manual", status=IncidentStatus.DETECTED)
        confirm_from_corroboration(inc, source_count=1)
        assert inc.status == IncidentStatus.DETECTED.value

    def test_corroborated_low_tier_source_confirms(self):
        inc = _inc(source="newsapi:x", status=IncidentStatus.DETECTED)
        confirm_from_corroboration(inc, source_count=2)
        assert inc.status == IncidentStatus.CONFIRMED.value
