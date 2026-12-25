import logging

import requests

from config.constants import HTTP_USER_AGENT
from config.schemas import WeatherContext, IncidentReport

logger = logging.getLogger(__name__)

# Cache weather responses to avoid burning API quota on repeated calls
_weather_cache: dict[tuple, WeatherContext] = {}


_FIELDS = (
    "temperature_2m,relative_humidity_2m,precipitation,weather_code,"
    "wind_speed_10m,wind_direction_10m,visibility"
)

# WMO weather interpretation codes
_WMO_CODES = {
    0: "Clear", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Freezing fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle",
    61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Heavy freezing rain",
    71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains", 80: "Light showers", 81: "Showers",
    82: "Violent showers", 85: "Snow showers", 86: "Heavy snow showers", 95: "Thunderstorm",
    96: "Thunderstorm with hail", 99: "Severe thunderstorm with hail",
}


class WeatherFetcher:
    """
    Current weather from Open-Meteo. No API key needed; free for
    non-commercial use (CC BY 4.0). Cached per location for 30 minutes.
    """

    BASE_URL = "https://api.open-meteo.com/v1/forecast"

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
        cache_key = (round(lat, 2), round(lon, 2))

        if not force_refresh and cache_key in _weather_cache:
            cached = _weather_cache[cache_key]
            if not cached.is_stale():
                logger.debug(f"Weather cache hit: {cache_key}")
                return cached

        try:
            resp = requests.get(
                self.BASE_URL,
                params={"latitude": lat, "longitude": lon, "current": _FIELDS},
                headers={"User-Agent": HTTP_USER_AGENT},
                timeout=10,
            )
            resp.raise_for_status()
            data = resp.json()
        except (requests.RequestException, ValueError) as e:
            # None, not a made-up "25C, calm": invented conditions used to
            # reach the allocator prompt as if they had been measured.
            logger.error(f"Weather fetch failed for ({lat},{lon}): {e}")
            return None

        ctx = self._parse_response(data)
        _weather_cache[cache_key] = ctx
        logger.info(
            f"Weather fetched: {ctx.location_name} | {ctx.condition} | {ctx.wind_speed_kmh:.0f}km/h"
        )
        return ctx

    def fetch_for_incident(self, incident: IncidentReport) -> WeatherContext | None:
        """Convenience method: fetch weather from incident's coordinates."""
        if incident.lat is None or incident.lon is None:
            logger.warning(f"No coordinates for {incident.id} — cannot fetch weather")
            return None
        return self.fetch(incident.lat, incident.lon)

    def _parse_response(self, data: dict) -> WeatherContext:
        """Map an Open-Meteo response -> WeatherContext model."""
        now = data["current"]

        def num(key: str, default: float = 0.0) -> float:
            value = now.get(key)
            return default if value is None else float(value)

        return WeatherContext(
            temperature_c=round(num("temperature_2m", 25), 1),
            wind_speed_kmh=round(num("wind_speed_10m"), 1),
            wind_direction_deg=num("wind_direction_10m"),
            rainfall_1h_mm=num("precipitation"),
            humidity_pct=num("relative_humidity_2m", 60),
            visibility_km=round(num("visibility", 10000) / 1000, 1),
            condition=_WMO_CODES.get(int(num("weather_code", -1)), "Unknown"),
            location_name=f"{data['latitude']:.2f}, {data['longitude']:.2f}",
        )
