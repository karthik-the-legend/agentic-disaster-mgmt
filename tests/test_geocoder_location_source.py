from datetime import datetime, timezone

from config.constants import LocationSource
from config.schemas import IncidentReport
from tools.geocoder import enrich_incident_coordinates, geocode_with_source


def _inc(location: str, lat=None, lon=None) -> IncidentReport:
    return IncidentReport(
        id="GEO001", title="Test", source="usgs", location=location, lat=lat, lon=lon,
        disaster_type="earthquake", severity="high",
        timestamp=datetime.now(timezone.utc), raw_text="test",
    )


class TestEnrichIncidentCoordinates:
    def test_already_has_coordinates_marked_source_provided(self):
        inc = _inc("Chennai", lat=13.08, lon=80.27)
        enrich_incident_coordinates(inc)
        assert inc.location_source == LocationSource.SOURCE_PROVIDED

    def test_fallback_table_match_marked_geocoded_fallback(self):
        inc = _inc("Chennai flooding")
        enrich_incident_coordinates(inc)
        assert inc.location_source == LocationSource.GEOCODED_FALLBACK
        assert inc.lat is not None and inc.lon is not None

    def test_unresolvable_location_marked_unresolved(self):
        inc = _inc("Location Unknown")
        enrich_incident_coordinates(inc)
        assert inc.location_source == LocationSource.UNRESOLVED
        assert inc.lat is None and inc.lon is None

    def test_does_not_overwrite_an_already_specific_source(self):
        """If a caller already labeled the location_source more precisely
        (e.g. an ingestion source marking it explicitly), don't clobber it."""
        inc = _inc("Chennai", lat=13.08, lon=80.27)
        inc.location_source = LocationSource.GEOCODED_LIVE
        enrich_incident_coordinates(inc)
        assert inc.location_source == LocationSource.GEOCODED_LIVE


class TestGeocodeWithSource:
    def test_returns_none_and_unresolved_for_empty_location(self):
        coords, source = geocode_with_source("")
        assert coords is None
        assert source == LocationSource.UNRESOLVED

    def test_returns_fallback_source_for_known_city(self):
        coords, source = geocode_with_source("Mumbai city update")
        assert coords is not None
        assert source == LocationSource.GEOCODED_FALLBACK
