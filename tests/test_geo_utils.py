# At the top of test_zone_mapper.py — add these with the other imports
from shapely.geometry import shape
from tools.zone_mapper import create_buffer_zone, create_wind_ellipse
from tools.geo_utils import haversine_distance_km, points_within_zone



class TestBufferZone:

    def test_returns_valid_geojson_polygon(self):
        """create_buffer_zone must return a valid GeoJSON Polygon dict."""
        zone = create_buffer_zone(13.08, 80.27, radius_km=10)
        assert zone["type"] == "Polygon"
        assert "coordinates" in zone
        # At minimum 4 coordinate pairs are required to close a polygon ring
        assert len(zone["coordinates"][0]) >= 4

    def test_larger_radius_produces_larger_polygon(self):
        """A 50km buffer must have substantially greater area than a 10km buffer."""
        zone_10 = create_buffer_zone(28.61, 77.21, radius_km=10)
        zone_50 = create_buffer_zone(28.61, 77.21, radius_km=50)
        area_10 = shape(zone_10).area
        area_50 = shape(zone_50).area
        # 5x radius -> ~25x area; threshold set at 20x for tolerance
        assert area_50 > area_10 * 20

    def test_wind_ellipse_is_wider_than_circle(self):
        """Wind-adjusted ellipse must cover a larger area than a plain circle."""
        circle = create_buffer_zone(13.08, 80.27, radius_km=8)
        ellipse = create_wind_ellipse(
            13.08,
            80.27,
            radius_km=8,
            wind_direction_deg=90,
            wind_speed_kmh=50,
        )
        assert shape(ellipse).area > shape(circle).area


class TestHaversineDistance:

    def test_same_point_returns_zero(self):
        """Distance from a point to itself must be exactly 0.0 km."""
        assert haversine_distance_km(13.08, 80.27, 13.08, 80.27) == 0.0

    def test_chennai_to_mumbai_approx_1033km(self):
        """Haversine distance between Chennai and Mumbai coords must be ~1033 km."""
        dist = haversine_distance_km(13.08, 80.27, 19.08, 72.88)
        assert 990 < dist < 1080  # actual result: ~1033 km


class TestPointsWithinZone:

    def test_point_inside_zone_is_returned(self):
        """A point near the zone centre must appear in the result list."""
        zone = create_buffer_zone(13.08, 80.27, radius_km=20)
        points = [{"name": "Inside Hospital", "lat": 13.09, "lon": 80.28}]
        result = points_within_zone(points, zone)
        assert len(result) == 1

    def test_point_outside_zone_not_returned(self):
        """A point ~160 km away must be excluded from a 5 km zone."""
        zone = create_buffer_zone(13.08, 80.27, radius_km=5)
        points = [{"name": "Far Hospital", "lat": 14.50, "lon": 80.27}]
        result = points_within_zone(points, zone)
        assert len(result) == 0
