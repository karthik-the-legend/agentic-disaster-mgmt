from config.constants import DisasterType
from agents.plugins.base import DisasterPlugin


class FirePlugin(DisasterPlugin):
    """Plugin for wildfire/fire disaster type."""

    @property
    def disaster_type(self) -> DisasterType:
        return DisasterType.FIRE

    def get_specific_prompts(self) -> dict[str, str]:
        return {
            "summarizer": "Focus on: wind speed/direction, humidity, hectares burned, containment percentage, evacuation zones.",
            "allocator": "Prioritize fire trucks and aerial tankers. Evacuation buses for downwind communities.",
            "alert_generator": "Include wind direction for evacuation routing. Warn about air quality.",
        }

    def get_relevant_resources(self) -> list[str]:
        return [
            "fire_trucks",
            "helicopters",
            "evacuation_buses",
            "medical_teams",
            "heavy_machinery",
            "food_water_packs",
        ]

    def get_geo_parameters(self) -> dict:
        return {
            "default_radius_km": 8.0,
            "radius_formula": "wind-adjusted ellipse",
            "shape": "ellipse",
        }

    def get_aftereffects(self) -> list[str]:
        return ["air pollution", "landslide risk from burned slopes", "wildlife displacement"]

    def validate(self, incident) -> list[str]:
        keywords = ["wind", "hectare", "acre", "contain", "blaze", "burn", "wildfire", "fire"]
        text = (incident.raw_text or "").lower()
        if not any(kw in text for kw in keywords):
            return [
                "No wind/containment/area-burned information found in the source text — "
                "the wind-adjusted impact zone for this fire may fall back to a plain "
                "circular estimate with no directional basis."
            ]
        return []
