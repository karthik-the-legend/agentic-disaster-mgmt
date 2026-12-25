import logging
import math

import geopandas as gpd
from shapely.geometry import Point, mapping
from shapely.ops import transform as shapely_transform
import pyproj

from config.constants import DisasterType
from config.schemas import IncidentReport
from config.plugin_registry import get_plugin
# Single source of truth for the AEQD circular buffer — this used to be
# duplicated here and in tools/geo_utils.py (langchain_tools.py imported
# the geo_utils copy while everything else used this one; they could
# silently drift apart). Consolidated into geo_utils.py since it has no
# project-internal dependencies of its own.
from tools.geo_utils import create_buffer_zone, unwrap_longitude


logger = logging.getLogger(__name__)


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

    from shapely.affinity import rotate, scale, translate

    base_circle = point_aeqd.buffer(radius_km * 1000)
    ellipse = scale(base_circle, xfact=1.0, yfact=stretch)
    # Shift downwind so the upwind edge stays one radius from the ignition
    # point: fire runs with the wind, not equally into it.
    ellipse = translate(ellipse, yoff=(stretch - 1.0) * radius_km * 1000)

    # Bearings run clockwise from north; shapely rotates anticlockwise.
    downwind_bearing = (wind_direction_deg + 180) % 360
    ellipse_rotated = rotate(ellipse, angle=-downwind_bearing, origin=point_aeqd)

    ellipse_wgs84 = shapely_transform(to_wgs84, ellipse_rotated)
    return mapping(unwrap_longitude(ellipse_wgs84, lon))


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

    # The issuing agency's own polygon always beats anything estimated here.
    if incident.official_area_geojson:
        area = _area_km2(incident.official_area_geojson)
        return incident.official_area_geojson, round(max(1.0, math.sqrt(area / math.pi)), 1)

    plugin = get_plugin(str(incident.disaster_type))
    geo_params = plugin.get_geo_parameters()
    shape = geo_params.get("shape", "circle")
    radius_km = geo_params.get("default_radius_km", 10.0)

    # Earthquake: scale by magnitude if available in raw_text
    if (
        incident.disaster_type == DisasterType.EARTHQUAKE
        or str(incident.disaster_type) == "earthquake"
    ):
        mag = incident.metrics.get("magnitude") or _extract_magnitude(incident.raw_text)
        if mag:
            radius_km = earthquake_radius_km(mag, incident.metrics.get("depth_km", 10.0))
    elif incident.metrics.get("area_km2"):
        # The source gave an area but no outline: draw a circle of that area.
        radius_km = round(max(1.0, math.sqrt(incident.metrics["area_km2"] / math.pi)), 1)

    # Fire with wind data: use ellipse
    if (
        incident.disaster_type == DisasterType.FIRE or str(incident.disaster_type) == "fire"
    ) and wind_speed_kmh > 10:
        zone_geojson = create_wind_ellipse(
            incident.lat, incident.lon, radius_km, wind_direction_deg, wind_speed_kmh
        )
    else:
        zone_geojson = create_buffer_zone(incident.lat, incident.lon, radius_km)

    logger.debug(
        f"Zone created: {incident.id} | {incident.disaster_type} | r={radius_km:.1f}km | shape={shape}"
    )
    return zone_geojson, radius_km


def earthquake_radius_km(magnitude: float, depth_km: float = 10.0) -> float:
    """
    Rough radius of potentially damaging shaking: 10^(0.5M - 1.5) km from the
    hypocentre, projected to the surface. About 32 km at M6 and 100 km at M7.

    Energy grows exponentially with magnitude, so the old linear rule
    (15 km x M) gave a harmless M4.5 a 68 km zone and an M8 only 120 km. It
    also ignored depth: an M5 at 500 km down damages nothing at the surface.
    This is a planning heuristic, not a ShakeMap.
    """
    reach = 10 ** (0.5 * magnitude - 1.5)
    # The first ~10 km of depth is already implied by the fit.
    excess = max(0.0, depth_km - 10.0)
    return round(max(5.0, math.sqrt(max(0.0, reach**2 - excess**2))), 1)


def _area_km2(geojson: dict) -> float:
    from shapely.geometry import shape

    geod = pyproj.Geod(ellps="WGS84")
    return abs(geod.geometry_area_perimeter(shape(geojson))[0]) / 1e6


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

    Sums the towns and cities (GeoNames) whose centre lies in the zone.
    Scattered rural population is not counted, so read it as a lower bound.

    Args:
        zone_geojson: GeoJSON polygon from create_buffer_zone()
        population_gdf: Optional GeoDataFrame with population data.
                        If None, uses the GeoNames gazetteer.

    Returns:
        Estimated number of people in the zone (rounded to nearest 100).
    """
    from shapely.geometry import shape

    zone_shape = shape(zone_geojson)

    if population_gdf is not None:
        zone_gdf = gpd.GeoDataFrame(geometry=[zone_shape], crs="EPSG:4326")
        within = gpd.sjoin(population_gdf, zone_gdf, predicate="within")
        return int(within["population"].sum())

    from tools.places import population_in_zone

    counted = population_in_zone(zone_geojson)
    return round(counted["population"], -2) if counted else 0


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
