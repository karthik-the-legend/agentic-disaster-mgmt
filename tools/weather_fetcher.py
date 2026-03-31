import logging
from datetime import datetime, timezone
from typing import Optional

import requests

from config.constants import WEATHER_API_KEY, WEATHER_BASE_URL
from config.schemas import WeatherContext, IncidentReport

logger = logging.getLogger(__name__)

# Cache weather responses to avoid burning API quota on repeated calls
_weather_cache: dict[tuple, WeatherContext] = {}


class WeatherFetcher:
    """
    Fetches real-time weather conditions from OpenWeatherMap API.
    Results are cached per location to avoid wasting free tier quota.

    Free tier: 60 calls/minute, 1,000,000 calls/month.
    Always fetch by (lat, lon) — more accurate than city name.
    """

    BASE_URL = "https://api.openweathermap.org/data/2.5/weather"

    def __init__(self):
        self.api_key = WEATHER_API_KEY
        if not self.api_key:
            logger.warning("WEATHER_API_KEY not set — weather features disabled")

    def fetch(self, lat: float, lon: float, force_refresh: bool = False) -> WeatherContext | None:
        """
        Fetch current weather for a coordinate pair.

        Uses cache to avoid repeated API calls for nearby locations.
        Cache key rounded to 2 decimal places (~1km precision).

        Args:
            lat, lon: WGS84 coordinates of the incident
            force_refresh: Bypass cache and fetch fresh data

        Returns:
            WeatherContext or None if API unavailable
        """
        if not self.api_key:
            return self._offline_fallback(lat, lon)

        cache_key = (round(lat, 2), round(lon, 2))

        if not force_refresh and cache_key in _weather_cache:
            cached = _weather_cache[cache_key]
            if not cached.is_stale():
                logger.debug(f"Weather cache hit: {cache_key}")
                return cached

        try:
            resp = requests.get(
                self.BASE_URL,
                params={
                    "lat":   lat,
                    "lon":   lon,
                    "appid": self.api_key,
                    "units": "metric",
                },
                timeout=8
            )
            resp.raise_for_status()
            data = resp.json()
        except requests.RequestException as e:
            logger.error(f"OWM API failed for ({lat},{lon}): {e}")
            return self._offline_fallback(lat, lon)

        ctx = self._parse_response(data)
        _weather_cache[cache_key] = ctx
        logger.info(f"Weather fetched: {ctx.location_name} | {ctx.condition} | {ctx.wind_speed_kmh:.0f}km/h")
        return ctx

    def fetch_for_incident(self, incident: IncidentReport) -> WeatherContext | None:
        """Convenience method: fetch weather from incident's coordinates."""
        if incident.lat is None or incident.lon is None:
            logger.warning(f"No coordinates for {incident.id} — cannot fetch weather")
            return None
        return self.fetch(incident.lat, incident.lon)

    def _parse_response(self, data: dict) -> WeatherContext:
        """Map OWM JSON response -> WeatherContext model."""
        wind  = data.get("wind", {})
        main  = data.get("main", {})
        rain  = data.get("rain", {})
        weather_list = data.get("weather", [{}])

        wind_speed_ms  = float(wind.get("speed", 0))
        wind_speed_kmh = round(wind_speed_ms * 3.6, 1)
        visibility_km  = round(data.get("visibility", 10000) / 1000, 1)

        return WeatherContext(
            temperature_c=     round(float(main.get("temp", 25)), 1),
            wind_speed_kmh=    wind_speed_kmh,
            wind_direction_deg=float(wind.get("deg", 0)),
            rainfall_1h_mm=    float(rain.get("1h", 0)),
            rainfall_3h_mm=    float(rain.get("3h", 0)),
            humidity_pct=      float(main.get("humidity", 60)),
            visibility_km=     visibility_km,
            condition=         weather_list[0].get("description", "unknown").title(),
            location_name=     data.get("name", "Unknown"),
        )

    def _offline_fallback(self, lat: float, lon: float) -> WeatherContext:
        """
        Return a neutral WeatherContext when API is unavailable.
        Pipeline continues — weather is enrichment, not a hard requirement.
        """
        return WeatherContext(
            location_name=f"({lat:.2f},{lon:.2f})",
            condition="Data unavailable — using defaults",
        )