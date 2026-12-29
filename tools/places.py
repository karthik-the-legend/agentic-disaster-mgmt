"""
tools/places.py — offline gazetteer (GeoNames, via the geonamescache package).

Replaces two guesses the pipeline used to make:
  - population was "zone area x India's average density", applied to every
    incident on Earth, including earthquakes under the open ocean;
  - reports carried no country, so nothing could tell an Indian incident
    from any other.

GeoNames data is CC BY 4.0 (geonames.org).
"""

import logging
import re
import threading
import time
from functools import lru_cache

import numpy as np

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_index = None
_retry_at = 0.0
EARTH_RADIUS_KM = 6371.0


class _Index:
    def __init__(self):
        import geonamescache

        gc = geonamescache.GeonamesCache(min_city_population=500)
        cities = [c for c in gc.get_cities().values() if c.get("population", 0) > 0]
        # Largest first, so a name lookup prefers the well-known place.
        cities.sort(key=lambda c: -c["population"])
        self.names = [c["name"] for c in cities]
        self.countries = [c["countrycode"] for c in cities]
        self.admin1 = [c.get("admin1code", "") for c in cities]
        self.country_names = {k: v["name"] for k, v in gc.get_countries().items()}
        self.population = np.array([c["population"] for c in cities], dtype=np.int64)
        self.lat = np.array([c["latitude"] for c in cities], dtype=np.float64)
        self.lon = np.array([c["longitude"] for c in cities], dtype=np.float64)
        self._lat_r, self._lon_r = np.radians(self.lat), np.radians(self.lon)
        self._cos = np.cos(self._lat_r)
        self.by_name: dict[str, list[int]] = {}
        for i, c in enumerate(cities):
            for n in {c["name"], *c.get("alternatenames", [])}:
                if n:
                    self.by_name.setdefault(n.strip().lower(), []).append(i)

    def distances(self, lat: float, lon: float) -> np.ndarray:
        la, lo = np.radians(lat), np.radians(lon)
        a = (
            np.sin((self._lat_r - la) / 2) ** 2
            + np.cos(la) * self._cos * np.sin((self._lon_r - lo) / 2) ** 2
        )
        return 2 * EARTH_RADIUS_KM * np.arcsin(np.sqrt(np.clip(a, 0, 1)))


def _get() -> _Index | None:
    """Load once. None if it cannot be loaded, so callers can degrade. A failure, such as
    a computer short of memory, is tried again after a minute instead of lasting."""
    global _index, _retry_at
    if _index is None and time.monotonic() >= _retry_at:
        with _lock:
            if _index is None and time.monotonic() >= _retry_at:
                try:
                    _index = _Index()
                    logger.info(f"Gazetteer ready: {len(_index.names)} places")
                except Exception as e:
                    logger.warning(f"Gazetteer unavailable: {e}")
                    _retry_at = time.monotonic() + 60
    return _index


def nearest_place(lat: float, lon: float) -> dict | None:
    """Closest populated place, with distance, country and population."""
    # Checked outside the cache: a list that could not be loaded for a moment
    # must not leave this spot without a country for as long as ADMS runs.
    return dict(_nearest(lat, lon)) if _get() else None


@lru_cache(maxsize=4096)
def _nearest(lat: float, lon: float) -> dict:
    idx = _index
    d = idx.distances(lat, lon)
    i = int(np.argmin(d))
    return {
        "name": idx.names[i],
        "country_code": idx.countries[i],
        "country": idx.country_names.get(idx.countries[i], idx.countries[i]),
        "population": int(idx.population[i]),
        "admin1": idx.admin1[i],
        "distance_km": round(float(d[i]), 1),
    }


def country_at(lat: float, lon: float, max_km: float = 150.0) -> str | None:
    """Country of the nearest place, or None far offshore. Approximate near borders."""
    p = nearest_place(round(lat, 3), round(lon, 3))
    return p["country_code"] if p and p["distance_km"] <= max_km else None


# GeoNames' codes for India's states and union territories.
INDIA_STATES = {
    "01": "Andaman and Nicobar Islands", "02": "Andhra Pradesh", "03": "Assam", "05": "Chandigarh",
    "07": "Delhi", "09": "Gujarat", "10": "Haryana", "11": "Himachal Pradesh", "12": "Jammu and Kashmir",
    "13": "Kerala", "14": "Lakshadweep", "16": "Maharashtra", "17": "Manipur", "18": "Meghalaya",
    "19": "Karnataka", "20": "Nagaland", "21": "Odisha", "22": "Puducherry", "23": "Punjab",
    "24": "Rajasthan", "25": "Tamil Nadu", "26": "Tripura", "28": "West Bengal", "29": "Sikkim",
    "30": "Arunachal Pradesh", "31": "Mizoram", "33": "Goa", "34": "Bihar", "35": "Madhya Pradesh",
    "36": "Uttar Pradesh", "37": "Chhattisgarh", "38": "Jharkhand", "39": "Uttarakhand",
    "40": "Telangana", "41": "Ladakh", "52": "Dadra and Nagar Haveli and Daman and Diu",
}


def state_at(lat: float, lon: float) -> str | None:
    """Indian state of the nearest town. Approximate near borders; None outside India."""
    p = nearest_place(round(lat, 3), round(lon, 3))
    if not p or p["country_code"] != "IN" or p["distance_km"] > 150:
        return None
    return INDIA_STATES.get(p["admin1"])


def population_in_zone(zone_geojson: dict) -> dict | None:
    """
    Sum the population of every GeoNames place whose centre is in the zone.
    Returns None if the gazetteer is unavailable.
    """
    from shapely import contains_xy
    from shapely.geometry import shape

    idx = _get()
    if idx is None:
        return None
    geom = shape(zone_geojson)
    minx, miny, maxx, maxy = geom.bounds
    # Zones may run past +/-180 (see geo_utils.unwrap_longitude).
    centre = (minx + maxx) / 2
    lon = idx.lon - 360 * np.round((idx.lon - centre) / 360)
    box = np.flatnonzero((lon >= minx) & (lon <= maxx) & (idx.lat >= miny) & (idx.lat <= maxy))
    hit = box[contains_xy(geom, lon[box], idx.lat[box])] if len(box) else box
    return {
        "population": int(idx.population[hit].sum()),
        "places": len(hit),
        "largest": [
            {"name": idx.names[i], "population": int(idx.population[i])} for i in hit[:5]
        ],
    }


def lookup_place(text: str, prefer_country: str | None = "IN") -> dict | None:
    """
    Resolve "Bhuj, Gujarat, India" style text offline, trying the most
    specific comma-separated part first. Exact names only, never fuzzy.
    """
    idx = _get()
    if idx is None:
        return None
    parts = [p.strip().lower() for p in re.split(r"[,;/]", text) if p.strip()]
    names = {v.lower(): k for k, v in idx.country_names.items()}
    stated = next((names[p] for p in reversed(parts) if p in names), None)
    for part in parts:
        hits = idx.by_name.get(part)
        if not hits or part in names:
            continue
        if stated:
            hits = [i for i in hits if idx.countries[i] == stated]
        elif prefer_country:
            hits = [i for i in hits if idx.countries[i] == prefer_country] or hits
        if hits:
            i = hits[0]
            return {
                "name": idx.names[i],
                "country_code": idx.countries[i],
                "lat": float(idx.lat[i]),
                "lon": float(idx.lon[i]),
            }
    return None
