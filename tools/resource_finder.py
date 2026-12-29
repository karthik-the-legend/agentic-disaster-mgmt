import logging
from pathlib import Path
from functools import lru_cache
from typing import Literal

import geopandas as gpd
from tools.geo_utils import haversine_distance_km

logger = logging.getLogger(__name__)

ResourceType = Literal["hospital", "ndrf_base", "all"]


# ─────────────────────────────────────────────────────────────────────────────
# LOAD RESOURCE DATA (cached — loaded once at import time)
# ─────────────────────────────────────────────────────────────────────────────


@lru_cache(maxsize=1)
def _load_hospitals() -> gpd.GeoDataFrame | None:
    path = Path("data/hospitals.geojson")
    if not path.exists():
        logger.warning("data/hospitals.geojson not found — run Overpass download first")
        return None
    gdf = gpd.read_file(path)
    gdf = gdf.set_crs("EPSG:4326", allow_override=True)
    logger.info(f"Loaded {len(gdf)} hospitals from GeoJSON")
    return gdf


@lru_cache(maxsize=1)
def _load_ndrf() -> gpd.GeoDataFrame | None:
    path = Path("data/ndrf_bases.geojson")
    if not path.exists():
        logger.warning("data/ndrf_bases.geojson not found — run create_ndrf_geojson.py first")
        return None
    gdf = gpd.read_file(path)
    gdf = gdf.set_crs("EPSG:4326", allow_override=True)
    logger.info(f"Loaded {len(gdf)} NDRF bases from GeoJSON")
    return gdf


# ─────────────────────────────────────────────────────────────────────────────
# PUBLIC API
# ─────────────────────────────────────────────────────────────────────────────


def has_hospital_list() -> bool:
    """False on a new copy: the list is a separate download, so "none found" would be wrong."""
    return _load_hospitals() is not None


def find_nearest_resources(
    lat: float,
    lon: float,
    radius_km: float = 50.0,
    resource_type: ResourceType = "all",
    max_results: int = 5,
) -> list[dict]:
    """
    Find nearest resource facilities to an incident location.

    Uses GeoPandas spatial join for efficient querying — even over
    4000+ hospital records this runs in under 200ms.

    Args:
        lat, lon: Incident coordinates (WGS84)
        radius_km: Search radius in km
        resource_type: "hospital", "ndrf_base", or "all"
        max_results: Maximum results to return per type

    Returns:
        List of dicts sorted by distance_km (closest first), each with:
        name, lat, lon, distance_km, travel_time_min, resource_type
    """
    results = []

    if resource_type in ("hospital", "all"):
        hospitals = _query_nearest(_load_hospitals(), lat, lon, radius_km, max_results)
        results.extend(hospitals)

    if resource_type in ("ndrf_base", "all"):
        # NDRF search radius is 4x — they cover larger distances
        ndrf = _query_nearest(_load_ndrf(), lat, lon, radius_km * 4, max_results)
        results.extend(ndrf)

    results.sort(key=lambda x: x["distance_km"])
    return results


def _query_nearest(
    gdf: gpd.GeoDataFrame | None, lat: float, lon: float, radius_km: float, max_results: int
) -> list[dict]:
    """Query a GeoDataFrame for features within radius_km of (lat, lon)."""
    if gdf is None:
        return []

    # Fast pre-filter using bounding box
    deg_radius = radius_km / 111.0
    bbox_filter = (
        (gdf.geometry.x >= lon - deg_radius)
        & (gdf.geometry.x <= lon + deg_radius)
        & (gdf.geometry.y >= lat - deg_radius)
        & (gdf.geometry.y <= lat + deg_radius)
    )
    candidates = gdf[bbox_filter].copy()

    if candidates.empty:
        return []

    # Precise Haversine distance
    candidates["distance_km"] = candidates.apply(
        lambda row: haversine_distance_km(lat, lon, row.geometry.y, row.geometry.x), axis=1
    )

    within = candidates[candidates["distance_km"] <= radius_km]
    nearest = within.nsmallest(max_results, "distance_km")

    results = []
    for _, row in nearest.iterrows():
        dist = round(row["distance_km"], 1)
        # Estimate travel time: avg 40km/h on Indian roads
        travel_min = round((dist / 40.0) * 60)

        # Get name from properties or direct column
        name = "Unknown"
        if "name" in row and row["name"]:
            name = row["name"]
        elif "properties" in row and isinstance(row["properties"], dict):
            name = row["properties"].get("name", "Unknown")

        resource_type = "unknown"
        if "resource_type" in row and row["resource_type"]:
            resource_type = row["resource_type"]
        elif "properties" in row and isinstance(row["properties"], dict):
            resource_type = row["properties"].get("resource_type", "unknown")

        results.append(
            {
                "name": name,
                "lat": round(row.geometry.y, 4),
                "lon": round(row.geometry.x, 4),
                "distance_km": dist,
                # Straight-line distance / an assumed average speed — NOT a
                # road-routing engine. No road-network/accessibility data is
                # integrated in this system, so this can be wildly wrong
                # wherever the direct path isn't drivable (rivers, terrain,
                # a damaged road from the disaster itself). See item 30.
                "travel_time_min": travel_min,
                "travel_time_is_routed_estimate": False,
                "resource_type": resource_type,
                # OSM data is a map of facility locations, not a live
                # availability feed — never assume a mapped facility is
                # currently operational.
                "operational_status": "UNKNOWN",
                "source": "openstreetmap",
            }
        )

    return results
