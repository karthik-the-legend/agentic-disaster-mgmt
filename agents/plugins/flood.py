from config.constants import DisasterType
from agents.plugins.base import DisasterPlugin


class FloodPlugin(DisasterPlugin):
    """Plugin for flood disaster type."""

    @property
    def disaster_type(self) -> DisasterType:
        return DisasterType.FLOOD

    def get_specific_prompts(self) -> dict[str, str]:
        return {
            "summarizer": "Focus on: river levels, rainfall amounts, affected low-lying areas, drainage capacity.",
            "allocator": "Consider river proximity and drainage capacity. Prioritize rescue boats for water rescue, pumps for drainage.",
            "alert_generator": "Include evacuation routes away from river banks and low-lying areas.",
        }

    def get_relevant_resources(self) -> list[str]:
        return [
            "rescue_boats",
            "medical_teams",
            "food_water_packs",
            "evacuation_buses",
            "helicopters",
            "search_rescue_teams",
        ]

    def get_geo_parameters(self) -> dict:
        return {
            "default_radius_km": 15.0,
            "radius_formula": "fixed 15km from river bank",
            "shape": "ellipse",
        }

    def get_aftereffects(self) -> list[str]:
        return ["waterborne disease", "infrastructure damage", "landslide risk"]

    def validate(self, incident) -> list[str]:
        keywords = ["rain", "river", "water level", "flood", "inundat", "drainage", "monsoon"]
        text = (incident.raw_text or "").lower()
        if not any(kw in text for kw in keywords):
            return [
                "No rainfall/river-level/drainage information found in the source text — "
                "the estimated impact zone and severity for this flood report may be "
                "based on limited information."
            ]
        return []
