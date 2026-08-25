from datetime import datetime, timezone

from agents.plugins.earthquake import EarthquakePlugin
from agents.plugins.fire import FirePlugin
from agents.plugins.flood import FloodPlugin
from config.schemas import IncidentReport


def _inc(raw_text: str) -> IncidentReport:
    return IncidentReport(
        id="PV001", title="Test", source="usgs", location="Chennai",
        disaster_type="earthquake", severity="high",
        timestamp=datetime.now(timezone.utc), raw_text=raw_text,
    )


class TestEarthquakePluginValidation:
    def test_missing_magnitude_produces_warning(self):
        warnings = EarthquakePlugin().validate(_inc("Ground shaking felt across the city"))
        assert len(warnings) == 1

    def test_present_magnitude_produces_no_warning(self):
        warnings = EarthquakePlugin().validate(_inc("Magnitude 6.5 earthquake reported"))
        assert warnings == []

    def test_alternate_magnitude_format_recognized(self):
        warnings = EarthquakePlugin().validate(_inc("M6.5 quake struck near the coast"))
        assert warnings == []


class TestFloodPluginValidation:
    def test_missing_flood_context_produces_warning(self):
        warnings = FloodPlugin().validate(_inc("Emergency services responded to the scene"))
        assert len(warnings) == 1

    def test_present_flood_context_produces_no_warning(self):
        warnings = FloodPlugin().validate(_inc("Heavy rainfall raised river levels overnight"))
        assert warnings == []


class TestFirePluginValidation:
    def test_missing_fire_context_produces_warning(self):
        warnings = FirePlugin().validate(_inc("An incident was reported in the area"))
        assert len(warnings) == 1

    def test_present_fire_context_produces_no_warning(self):
        warnings = FirePlugin().validate(_inc("Strong winds fanned the blaze across 200 hectares"))
        assert warnings == []


class TestGetAftereffects:
    def test_each_plugin_returns_nonempty_aftereffects(self):
        assert len(EarthquakePlugin().get_aftereffects()) > 0
        assert len(FloodPlugin().get_aftereffects()) > 0
        assert len(FirePlugin().get_aftereffects()) > 0
