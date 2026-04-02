import logging
import geopandas as gpd
from shapely.geometry import Point, mapping
from shapely.ops import transform as shapely_transform
import pyproj

from config.constants import DisasterType
from config.schemas import IncidentReport
from config.plugin_registry import get_plugin


logger = logging.getLogger(__name__)


# ─────────────────────────────────────────────────────────────────────────────
# CORE: Accurate buffer zone using azimuthal equidistant projection
# ─────────────────────────────────────────────────────────────────────────────


def create_buffer_zone(lat: float, lon: float, radius_km: float) -> dict:
    """
    Create an accurate circular buffer zone using AEQD projection.

    Unlike simple degree-based buffers, this is accurate to within 0.1%
    at any latitude. Uses the azimuthal equidistant CRS centred on the
    incident point.

    Args:
        lat: Incident latitude (WGS84)
        lon: Incident longitude (WGS84)
        radius_km: Impact radius in kilometres

    Returns:
        GeoJSON dict (Polygon type, EPSG:4326)
    """
    aeqd_crs = pyproj.CRS(
        f"+proj=aeqd +lat_0={lat} +lon_0={lon} " f"+x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs"
    )
    wgs84 = pyproj.CRS("EPSG:4326")

    to_aeqd = pyproj.Transformer.from_crs(wgs84, aeqd_crs, always_xy=True).transform
    to_wgs84 = pyproj.Transformer.from_crs(aeqd_crs, wgs84, always_xy=True).transform

    point_aeqd = shapely_transform(to_aeqd, Point(lon, lat))
    circle_aeqd = point_aeqd.buffer(radius_km * 1000)  # km -> metres
    circle_wgs84 = shapely_transform(to_wgs84, circle_aeqd)

    logger.debug(f"Zone: ({lat:.4f},{lon:.4f}) r={radius_km}km")
    return mapping(circle_wgs84)


def create_wind_ellipse(
    lat: float, lon: float, radius_km: float, wind_direction_deg: float, wind_speed_kmh: float
) -> dict:
    """
    Create a wind-adjusted elliptical zone for fire/cyclone incidents.
    The ellipse is stretched 2-3x downwind based on wind speed.

    Args:
        wind_direction_deg: Direction wind IS COMING FROM (meteorological convention)
                            90 = east wind (blows westward)
        wind_speed_kmh: Wind speed in km/h
    """
    stretch = 1.0 + (wind_speed_kmh / 60.0)
    stretch = min(stretch, 3.5)

    aeqd_crs = pyproj.CRS(
        f"+proj=aeqd +lat_0={lat} +lon_0={lon} +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs"
    )
    wgs84 = pyproj.CRS("EPSG:4326")
    to_aeqd = pyproj.Transformer.from_crs(wgs84, aeqd_crs, always_xy=True).transform
    to_wgs84 = pyproj.Transformer.from_crs(aeqd_crs, wgs84, always_xy=True).transform

    point_aeqd = shapely_transform(to_aeqd, Point(lon, lat))

    from shapely.affinity import scale, rotate

    base_circle = point_aeqd.buffer(radius_km * 1000)
    ellipse = scale(base_circle, xfact=1.0, yfact=stretch)

    fire_direction = (wind_direction_deg + 180) % 360
    ellipse_rotated = rotate(ellipse, angle=fire_direction, origin=point_aeqd)

    ellipse_wgs84 = shapely_transform(to_wgs84, ellipse_rotated)
    return mapping(ellipse_wgs84)


# ─────────────────────────────────────────────────────────────────────────────
# HIGH-LEVEL: Zone from IncidentReport (uses plugin for parameters)
# ─────────────────────────────────────────────────────────────────────────────


def zone_from_incident(
    incident: IncidentReport,
    wind_direction_deg: float = 0.0,
    wind_speed_kmh: float = 0.0,
) -> tuple[dict, float]:
    """
    Create the appropriate impact zone for an incident using its plugin.

    Returns:
        (geojson_dict, radius_km) tuple
    """
    if incident.lat is None or incident.lon is None:
        logger.warning(f"No coordinates for incident {incident.id} — cannot create zone")
        return {}, 10.0

    plugin = get_plugin(str(incident.disaster_type))
    geo_params = plugin.get_geo_parameters()
    shape = geo_params.get("shape", "circle")
    radius_km = geo_params.get("default_radius_km", 10.0)

    # Earthquake: scale by magnitude if available in raw_text
    if (
        incident.disaster_type == DisasterType.EARTHQUAKE
        or str(incident.disaster_type) == "earthquake"
    ):
        mag = _extract_magnitude(incident.raw_text)
        if mag:
            radius_km = max(15.0, mag * 15.0)

    # Fire with wind data: use ellipse
    if (
        incident.disaster_type == DisasterType.FIRE or str(incident.disaster_type) == "fire"
    ) and wind_speed_kmh > 10:
        zone_geojson = create_wind_ellipse(
            incident.lat, incident.lon, radius_km, wind_direction_deg, wind_speed_kmh
        )
    else:
        zone_geojson = create_buffer_zone(incident.lat, incident.lon, radius_km)

    logger.info(
        f"Zone created: {incident.id} | {incident.disaster_type} | r={radius_km:.1f}km | shape={shape}"
    )
    return zone_geojson, radius_km


def _extract_magnitude(text: str) -> float | None:
    """Extract earthquake magnitude from raw text using regex."""
    import re

    match = re.search(r"(?:magnitude|mag\.?)\s*(\d+\.?\d*)", text, re.IGNORECASE)
    if match:
        return float(match.group(1))
    match = re.search(r"\bM(\d+\.?\d*)\b", text)
    if match:
        return float(match.group(1))
    return None


# ─────────────────────────────────────────────────────────────────────────────
# POPULATION ESTIMATION
# ─────────────────────────────────────────────────────────────────────────────


def estimate_population_in_zone(
    zone_geojson: dict, population_gdf: gpd.GeoDataFrame | None = None
) -> int:
    """
    Estimate population within an impact zone using GeoPandas spatial join.

    For offline/testing use the simplified formula (area x density).
    For production: download Natural Earth population density raster.

    Args:
        zone_geojson: GeoJSON polygon from create_buffer_zone()
        population_gdf: Optional GeoDataFrame with population data.
                        If None, uses India average density (400/km2).

    Returns:
        Estimated number of people in the zone (rounded to nearest 100).
    """
    from shapely.geometry import shape

    zone_shape = shape(zone_geojson)

    if population_gdf is not None:
        zone_gdf = gpd.GeoDataFrame(geometry=[zone_shape], crs="EPSG:4326")
        within = gpd.sjoin(population_gdf, zone_gdf, predicate="within")
        return int(within["population"].sum())

    # Fallback: area-based estimate
    area_deg2 = zone_shape.area
    area_km2 = area_deg2 * (111.32**2)
    india_avg_density = 400
    estimated = int(area_km2 * india_avg_density)
    return round(estimated, -2)


# ─────────────────────────────────────────────────────────────────────────────
# GEOJSON EXPORT
# ─────────────────────────────────────────────────────────────────────────────


def save_zone_geojson(zone_geojson: dict, incident_id: str, output_dir: str = "data/zones") -> str:
    """Save a zone polygon to a GeoJSON file for external consumption."""
    import json
    import os

    os.makedirs(output_dir, exist_ok=True)
    path = f"{output_dir}/{incident_id}_zone.geojson"
    feature = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": zone_geojson,
                "properties": {"incident_id": incident_id},
            }
        ],
    }
    with open(path, "w") as f:
        json.dump(feature, f, indent=2)
    logger.info(f"Zone saved: {path}")
    return path
