import logging
from functools import lru_cache
from typing import Optional

from geopy.geocoders import Nominatim
from geopy.extra.rate_limiter import RateLimiter
from geopy.exc import GeocoderTimedOut, GeocoderServiceError

from config.constants import LocationSource
from tools.places import lookup_place

logger = logging.getLogger(__name__)

# Nominatim REQUIRES a User-Agent string that identifies your app
_geolocator = Nominatim(user_agent="agentic-disaster-mgmt/1.0 (disaster-response-ai)")

# Rate limiter: enforce 1.1 seconds between requests (Nominatim policy)
_geocode_fn = RateLimiter(
    _geolocator.geocode,
    min_delay_seconds=1.1,
    error_wait_seconds=5.0,
    max_retries=2,
    swallow_exceptions=True,  # Returns None instead of raising
)

# Fallback coordinate table for common locations
# Used when Nominatim times out (e.g. no internet in demo)
FALLBACK_COORDS = {
    "chennai": (13.0827, 80.2707),
    "mumbai": (19.0760, 72.8777),
    "kolkata": (22.5726, 88.3639),
    "delhi": (28.6139, 77.2090),
    "new delhi": (28.6139, 77.2090),
    "bangalore": (12.9716, 77.5946),
    "hyderabad": (17.3850, 78.4867),
    "ahmedabad": (23.0225, 72.5714),
    "bhuj": (23.2420, 69.6669),
    "guwahati": (26.1445, 91.7362),
    "port blair": (11.6234, 92.7265),
    "nainital": (29.3803, 79.4636),
    "kohima": (25.6701, 94.1086),
    "japan": (36.2048, 138.2529),
    "indonesia": (-2.5489, 118.0149),
    "chile": (-35.6751, -71.5430),
    "philippines": (12.8797, 121.7740),
}


@lru_cache(maxsize=256)  # Cache repeated lookups — saves API calls
def geocode(location_str: str) -> Optional[tuple[float, float]]:
    """
    Convert a location string to (latitude, longitude).

    Lookup order:
      1. Fallback table (instant, no API call)
      2. Nominatim API (live, rate-limited)

    Args:
        location_str: e.g. "Chennai, Tamil Nadu, India"

    Returns:
        (lat, lon) tuple or None if not found.
    """
    coords, _source = geocode_with_source(location_str)
    return coords


@lru_cache(maxsize=256)
def geocode_with_source(location_str: str) -> tuple[Optional[tuple[float, float]], LocationSource]:
    """
    Same as geocode(), but also reports HOW the coordinates were resolved
    — the fallback table is a coarse city-center approximation, while a
    live Nominatim lookup is more precise. Callers that care about
    geospatial confidence (coordinator.py) should use this, not geocode().
    """
    if not location_str or location_str == "Location Unknown":
        return None, LocationSource.UNRESOLVED

    loc_lower = location_str.lower().strip()

    # 1. Offline gazetteer — exact place names, town-centre precision
    place = lookup_place(location_str)
    if place:
        return (place["lat"], place["lon"]), LocationSource.GEOCODED_FALLBACK

    # 2. Substring match on a short table — coarse. After the gazetteer,
    # because "Kyoto, Japan" would otherwise resolve to the centre of Japan.
    for key, coords in FALLBACK_COORDS.items():
        if key in loc_lower:
            logger.debug(f"Geocode from fallback: {location_str} -> {coords}")
            return coords, LocationSource.GEOCODED_FALLBACK

    # 3. Live Nominatim lookup — more precise
    try:
        result = _geocode_fn(location_str)
        if result:
            coords = (round(result.latitude, 4), round(result.longitude, 4))
            logger.info(f"Geocoded: '{location_str}' -> {coords}")
            return coords, LocationSource.GEOCODED_LIVE
    except (GeocoderTimedOut, GeocoderServiceError) as e:
        logger.warning(f"Nominatim failed for '{location_str}': {e}")

    logger.warning(f"Could not geocode: '{location_str}'")
    return None, LocationSource.UNRESOLVED


def enrich_incident_coordinates(incident) -> None:
    """
    In-place geocoding: if incident has no lat/lon, attempt to resolve
    from its location string and record HOW it was resolved
    (incident.location_source) so downstream geospatial confidence
    reflects the real precision, not a flat assumption.
    Modifies the incident object directly.
    """
    if incident.lat is not None and incident.lon is not None:
        # Coordinates already present — presumably source-provided (e.g.
        # USGS epicenter) or user-supplied. Only set location_source if
        # the caller hasn't already labeled it more specifically.
        if incident.location_source == LocationSource.UNRESOLVED:
            incident.location_source = LocationSource.SOURCE_PROVIDED
        return

    coords, source = geocode_with_source(incident.location)
    incident.location_source = source
    if coords:
        incident.lat = coords[0]
        incident.lon = coords[1]
