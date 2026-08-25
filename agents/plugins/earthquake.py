import re

from config.constants import DisasterType
from agents.plugins.base import DisasterPlugin

_MAGNITUDE_RE = re.compile(r"(?:magnitude|mag\.?)\s*(\d+\.?\d*)|\bM(\d+\.?\d*)\b", re.IGNORECASE)


class EarthquakePlugin(DisasterPlugin):
    """Plugin for earthquake disaster type."""

    @property
    def disaster_type(self) -> DisasterType:
        return DisasterType.EARTHQUAKE

    def get_specific_prompts(self) -> dict[str, str]:
        return {
            "summarizer": "Focus on: magnitude, depth, epicenter location, building collapses, aftershock risk.",
            "allocator": "Prioritize search and rescue teams for trapped survivors. Heavy machinery for debris removal.",
            "alert_generator": "Warn about aftershocks. Advise staying away from damaged structures.",
        }

    def get_relevant_resources(self) -> list[str]:
        return [
            "search_rescue_teams",
            "medical_teams",
            "heavy_machinery",
            "helicopters",
            "food_water_packs",
            "evacuation_buses",
        ]

    def get_geo_parameters(self) -> dict:
        return {
            "default_radius_km": 75.0,
            "radius_formula": "magnitude * 15",
            "shape": "circle",
        }

    def get_aftereffects(self) -> list[str]:
        return ["aftershocks", "tsunami risk", "landslide", "gas leaks", "building collapse"]

    def validate(self, incident) -> list[str]:
        warnings = []
        if not _MAGNITUDE_RE.search(incident.raw_text or ""):
            warnings.append(
                "No magnitude figure found in the source text — impact-zone radius and "
                "severity for this earthquake may be based on an unreliable/default estimate."
            )
        return warnings
