import logging
import math
from shapely.geometry import Point, mapping
from shapely.ops import transform
import pyproj

logger = logging.getLogger(__name__)

# ─────────────────────────────────────────────────────────
# IMPACT ZONE CREATION
# ─────────────────────────────────────────────────────────


def create_buffer_zone(
    lat: float,
    lon: float,
    radius_km: float,
) -> dict:
    """
    Create a circular buffer zone around an incident location.

    Uses azimuthal equidistant projection for accurate km distances
    (simple degree-based buffers are inaccurate near poles/equator).

    Args:
        lat: Incident latitude
        lon: Incident longitude
        radius_km: Impact radius in kilometres

    Returns:
        GeoJSON dict of the circle polygon (EPSG:4326)

    Example:
        zone = create_buffer_zone(13.08, 80.27, radius_km=10)
        # Returns GeoJSON polygon covering 10km around Chennai
    """
    aeqd_crs = pyproj.CRS(
        f"+proj=aeqd +lat_0={lat} +lon_0={lon} +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs"
    )
    wgs84 = pyproj.CRS("EPSG:4326")

    project_to_aeqd = pyproj.Transformer.from_crs(wgs84, aeqd_crs, always_xy=True).transform
    project_to_wgs84 = pyproj.Transformer.from_crs(aeqd_crs, wgs84, always_xy=True).transform

    point_aeqd = transform(project_to_aeqd, Point(lon, lat))
    circle_aeqd = point_aeqd.buffer(radius_km * 1000)  # km -> metres
    circle_wgs84 = transform(project_to_wgs84, circle_aeqd)

    return mapping(unwrap_longitude(circle_wgs84, lon))  # Returns GeoJSON dict


def unwrap_longitude(geometry, centre_lon: float):
    """
    Keep a shape that crosses the antimeridian in one piece by letting its
    longitudes run past 180. Otherwise a small zone near Fiji becomes a band
    around the whole planet, on the map and in the population count.
    """
    return transform(
        lambda x, y: ([v - 360 * round((v - centre_lon) / 360) for v in x], y), geometry
    )


# NOTE: disaster-type default radii live in each DisasterPlugin's
# get_geo_parameters() (agents/plugins/*.py), not here. A second,
# unused RADIUS_MAP used to live in this module too — including entries
# for cyclone/tsunami/landslide, which have no plugin implementation yet
# (see config/plugin_registry.py) — and could silently drift out of sync
# with the plugin values, or imply support for disaster types that don't
# actually have working plugins/tests. Removed; use get_plugin(type)
# .get_geo_parameters()["default_radius_km"] instead.


# ─────────────────────────────────────────────────────────
# SPATIAL QUERIES
# ─────────────────────────────────────────────────────────


def points_within_zone(
    points: list[dict],
    zone_geojson: dict,
) -> list[dict]:
    """
    Filter a list of point features to those within a zone polygon.

    Args:
        points: List of dicts with 'lat', 'lon', and any other fields.
                e.g. [{"name": "AIIMS", "lat": 28.56, "lon": 77.21}]
        zone_geojson: GeoJSON polygon from create_buffer_zone()

    Returns:
        Subset of points inside the zone.
    """
    from shapely.geometry import shape

    zone_shape = shape(zone_geojson)
    results = []

    for p in points:
        lat, lon = p.get("lat"), p.get("lon")
        if lat is None or lon is None:
            continue
        point_shape = Point(lon, lat)
        if zone_shape.contains(point_shape):
            results.append(p)

    return results


def haversine_distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """
    Calculate straight-line distance between two lat/lon points in km.
    Uses the Haversine formula — accurate to within 0.5% for most distances.
    """
    R = 6371.0  # Earth radius in km
    lat1, lon1, lat2, lon2 = map(math.radians, [lat1, lon1, lat2, lon2])
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    a = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return round(2 * R * math.asin(math.sqrt(a)), 2)
