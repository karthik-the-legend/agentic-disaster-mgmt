from datetime import datetime, timezone, timedelta
import logging
import requests

from config.constants import USGS_API_URL, USGS_SEVERITY_MAP, Severity, DisasterType
from config.schemas import IncidentReport

logger = logging.getLogger(__name__)


class USGSFetcher:
    """
    Fetches earthquake data from the USGS Earthquake Hazards API.
    No API key required. Returns data as IncidentReport objects.

    API Docs: https://earthquake.usgs.gov/fdsnws/event/1/
    """

    BASE_URL = "https://earthquake.usgs.gov/fdsnws/event/1/query"

    def fetch_recent(
        self,
        min_magnitude: float = 4.5,
        hours_back: int = 24,
        limit: int = 20,
    ) -> list[IncidentReport]:
        """
        Fetch recent earthquakes and return as IncidentReport list.

        Args:
            min_magnitude: Minimum Richter magnitude (default 4.5).
            hours_back: How many hours of history to fetch.
            limit: Maximum number of events to return.

        Returns:
            List of IncidentReport objects, severity auto-mapped from magnitude.
        """
        start_time = (
            datetime.now(timezone.utc) - timedelta(hours=hours_back)
        ).strftime("%Y-%m-%dT%H:%M:%S")

        params = {
            "format":       "geojson",
            "minmagnitude": min_magnitude,
            "starttime":    start_time,
            "orderby":      "magnitude",
            "limit":        limit,
        }

        try:
            resp = requests.get(self.BASE_URL, params=params, timeout=15)
            resp.raise_for_status()
            data = resp.json()
        except requests.RequestException as e:
            logger.error(f"USGS fetch failed: {e}")
            return []

        features = data.get("features", [])
        incidents = []

        for feature in features:
            incident = self._feature_to_incident(feature)
            if incident:
                incidents.append(incident)

        logger.info(f"USGS: {len(incidents)} earthquakes >= M{min_magnitude} in last {hours_back}h")
        return incidents

    def _feature_to_incident(self, feature: dict) -> IncidentReport | None:
        """Map a single GeoJSON feature -> IncidentReport."""
        try:
            props = feature["properties"]
            coords = feature["geometry"]["coordinates"]
            lon, lat, depth = coords[0], coords[1], coords[2]

            mag = props.get("mag", 0.0)
            place = props.get("place", "Unknown location")
            time_ms = props.get("time", 0)

            severity = self._magnitude_to_severity(mag)

            tsunami_risk = bool(props.get("tsunami", 0))
            disaster_type = (
                DisasterType.TSUNAMI if tsunami_risk
                else DisasterType.EARTHQUAKE
            )

            return IncidentReport(
                id=f"usgs-{feature['id']}",
                title=f"M{mag} Earthquake - {place}",
                source="usgs",
                location=place,
                lat=lat,
                lon=lon,
                disaster_type=disaster_type,
                severity=severity,
                timestamp=datetime.fromtimestamp(time_ms / 1000, tz=timezone.utc),
                raw_text=(
                    f"Magnitude {mag} earthquake reported {place}. "
                    f"Depth: {depth:.1f}km. Tsunami risk: {tsunami_risk}."
                ),
            )
        except (KeyError, IndexError, TypeError) as e:
            logger.warning(f"Could not parse USGS feature: {e}")
            return None

    def _magnitude_to_severity(self, mag: float) -> Severity:
        """Map Richter magnitude to Severity enum using config table."""
        for (low, high), severity in USGS_SEVERITY_MAP.items():
            if low <= mag < high:
                return severity
        return Severity.LOW  # Below minimum threshold