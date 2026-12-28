import pytest
from shapely.geometry import Point, shape

from config.schemas import IncidentReport
from tools.geo_utils import create_buffer_zone
from tools.zone_mapper import create_wind_ellipse, earthquake_radius_km, zone_from_incident


class TestFireZoneDirection:
    @pytest.mark.parametrize("wind_from, downwind, upwind", [
        (270, (13.0, 80.15), (13.0, 79.85)),   # westerly pushes fire east
        (225, (13.1, 80.1), (12.9, 79.9)),     # south-westerly pushes it north-east
        (0, (12.85, 80.0), (13.15, 80.0)),     # northerly pushes it south
    ])
    def test_zone_extends_downwind(self, wind_from, downwind, upwind):
        zone = shape(create_wind_ellipse(13.0, 80.0, 8, wind_from, 60))
        assert zone.contains(Point(downwind[1], downwind[0]))
        assert not zone.contains(Point(upwind[1], upwind[0]))


class TestEarthquakeRadius:
    def test_grows_exponentially(self):
        assert earthquake_radius_km(5) == pytest.approx(10, abs=1)
        assert earthquake_radius_km(7) == pytest.approx(100, abs=1)

    def test_very_deep_quake_has_minimal_surface_zone(self):
        assert earthquake_radius_km(5, depth_km=530) == 5.0


def test_official_polygon_is_used_unchanged():
    area = {"type": "Polygon", "coordinates": [[[80, 13], [80.2, 13], [80.2, 13.2], [80, 13]]]}
    inc = IncidentReport(
        title="t", source="nws", location="x", lat=13.05, lon=80.1, disaster_type="flood",
        official_area_geojson=area,
    )
    zone, radius = zone_from_incident(inc)
    assert zone == area and 5 < radius < 15


def test_zone_across_the_antimeridian_stays_small():
    minx, _, maxx, _ = shape(create_buffer_zone(-17.0, 179.95, 50)).bounds
    assert maxx - minx < 2


class TestGazetteer:
    @pytest.fixture(autouse=True)
    def _needs_data(self):
        pytest.importorskip("geonamescache")

    def test_no_people_in_the_open_ocean(self):
        from tools.places import country_at, population_in_zone

        assert population_in_zone(create_buffer_zone(-40.0, -120.0, 75))["population"] == 0
        assert country_at(-40.0, -120.0) is None

    def test_city_population_is_counted(self):
        from tools.places import population_in_zone

        found = population_in_zone(create_buffer_zone(13.08, 80.27, 25))
        assert found["population"] > 4_000_000
        assert found["largest"][0]["name"] == "Chennai"

    def test_zone_across_the_antimeridian_counts_both_sides(self):
        from tools.places import population_in_zone

        # Taveuni, Fiji sits almost on the 180th meridian.
        west = population_in_zone(create_buffer_zone(-16.8, 179.9, 150))["places"]
        east = population_in_zone(create_buffer_zone(-16.8, -179.9, 150))["places"]
        assert west > 0 and abs(west - east) <= max(3, west // 2)

    def test_lookup_prefers_the_stated_country(self):
        from tools.places import lookup_place

        assert lookup_place("Hyderabad, Pakistan")["country_code"] == "PK"
        assert lookup_place("Hyderabad")["country_code"] == "IN"
        assert lookup_place("Qwertyville") is None


def test_place_list_recovers_after_a_failed_load(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import Mock

    from tools import places

    loaded = SimpleNamespace(names=[])
    load = Mock(side_effect=[MemoryError(), loaded])
    monkeypatch.setattr(places, "_Index", load)
    monkeypatch.setattr(places, "_index", None)
    monkeypatch.setattr(places, "_retry_at", 0.0)
    assert places._get() is None
    assert places._get() is None and load.call_count == 1  # not again straight away
    monkeypatch.setattr(places, "_retry_at", 0.0)
    assert places._get() is loaded


def test_the_quick_check_never_drops_a_close_outline():
    """_near skips outlines whose box is far away. It must agree with the exact distance."""
    from shapely.geometry import box

    from api.main import _km_to_area, _surely_beyond

    areas = [box(74.4, 32.8, 75.2, 33.6), box(179, -20, 181, -17), box(-60, 70, -50, 80)]
    for area in areas:
        for lat in range(-85, 86, 5):
            for lon in range(-180, 181, 6):
                if _surely_beyond(area, lat, lon, 301):
                    assert _km_to_area(area, lat, lon) > 300
