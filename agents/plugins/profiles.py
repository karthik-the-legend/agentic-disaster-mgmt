"""
Declarative plugins for hazards that need guidance text and parameters but
no custom logic. Hazards with their own validation rules (flood, earthquake,
fire) keep a dedicated module.
"""

from config.constants import DisasterType
from agents.plugins.base import DisasterPlugin


class ProfilePlugin(DisasterPlugin):
    def __init__(
        self,
        disaster_type: DisasterType,
        *,
        resources: list[str],
        radius_km: float,
        prompts: dict[str, str],
        aftereffects: list[str],
    ):
        self._type = disaster_type
        self._resources = resources
        self._radius_km = radius_km
        self._prompts = prompts
        self._aftereffects = aftereffects

    @property
    def disaster_type(self) -> DisasterType:
        return self._type

    def get_specific_prompts(self) -> dict[str, str]:
        return dict(self._prompts)

    def get_relevant_resources(self) -> list[str]:
        return list(self._resources)

    def get_geo_parameters(self) -> dict:
        return {
            "default_radius_km": self._radius_km,
            "radius_formula": f"fixed {self._radius_km:g}km",
            "shape": "circle",
        }

    def get_aftereffects(self) -> list[str]:
        return list(self._aftereffects)


# Order matters: the planning baseline (DisasterPlugin.baseline_resources)
# treats earlier entries as higher priority.
PROFILE_PLUGINS = [
    ProfilePlugin(
        DisasterType.CYCLONE,
        resources=["evacuation_buses", "search_rescue_teams", "medical_teams", "food_water_packs",
                   "rescue_boats", "heavy_machinery", "helicopters"],
        radius_km=100.0,
        prompts={
            "classifier": "Hurricanes and typhoons are cyclones. Inland flooding from landfall is a secondary type.",
            "allocator": "Evacuation comes before landfall; helicopters and boats cannot operate in peak wind. Plan for storm surge on the coast and tree/debris clearance afterwards.",
            "alert_generator": "Tell people to move to a shelter before landfall and warn about the calm eye.",
        },
        aftereffects=["storm surge", "inland flooding", "power outage", "landslides", "waterborne disease"],
    ),
    ProfilePlugin(
        DisasterType.TSUNAMI,
        resources=["evacuation_buses", "search_rescue_teams", "medical_teams", "rescue_boats",
                   "helicopters", "food_water_packs", "heavy_machinery"],
        radius_km=100.0,
        prompts={
            "allocator": "Vertical and inland evacuation is the only effective early action. Stage teams outside the inundation zone until the warning is lifted.",
            "alert_generator": "Tell people to move to high ground now and to stay there, because later waves can be larger.",
        },
        aftereffects=["further waves", "aftershocks", "saltwater contamination", "coastal infrastructure loss"],
    ),
    ProfilePlugin(
        DisasterType.LANDSLIDE,
        resources=["search_rescue_teams", "heavy_machinery", "medical_teams", "helicopters",
                   "evacuation_buses", "food_water_packs"],
        radius_km=5.0,
        prompts={
            "allocator": "Slopes can fail again. Balance heavy machinery against the risk to rescuers, and plan for blocked roads.",
            "alert_generator": "Tell people to leave slopes and stream channels, and to watch for further slides.",
        },
        aftereffects=["repeat slides", "blocked roads", "river damming and flash flood", "cut utilities"],
    ),
    ProfilePlugin(
        DisasterType.AVALANCHE,
        resources=["search_rescue_teams", "medical_teams", "helicopters", "heavy_machinery", "food_water_packs"],
        radius_km=10.0,
        prompts={
            "allocator": "Burial survival falls sharply after about 15 minutes. Favour teams already near the site.",
            "alert_generator": "Tell people to avoid the slopes and valleys named in the source, and to stay off closed roads.",
        },
        aftereffects=["further avalanches", "blocked mountain roads", "isolated settlements"],
    ),
    ProfilePlugin(
        DisasterType.STORM,
        resources=["search_rescue_teams", "medical_teams", "evacuation_buses", "food_water_packs",
                   "heavy_machinery", "rescue_boats", "helicopters"],
        radius_km=25.0,
        prompts={
            "allocator": "Match resources to the specific hazard in the text: wind, hail, heavy rain, snow or fog.",
            "alert_generator": "Tell people to stay indoors and avoid travel while the warning is in force.",
        },
        aftereffects=["flash flooding", "power outage", "fallen trees", "transport disruption"],
    ),
    ProfilePlugin(
        DisasterType.VOLCANO,
        resources=["evacuation_buses", "medical_teams", "search_rescue_teams", "food_water_packs",
                   "helicopters", "heavy_machinery"],
        radius_km=20.0,
        prompts={
            "allocator": "Ash grounds aircraft and clogs engines. Medical teams need respiratory supplies.",
            "alert_generator": "Tell people to stay out of the exclusion zone, cover nose and mouth, and avoid river valleys.",
        },
        aftereffects=["ashfall", "lahars", "respiratory illness", "aviation disruption", "roof collapse"],
    ),
    ProfilePlugin(
        DisasterType.HEATWAVE,
        resources=["medical_teams", "food_water_packs", "evacuation_buses"],
        radius_km=50.0,
        prompts={
            "allocator": "Focus on water points, cooling centres and heat-stroke care, not rescue equipment.",
            "alert_generator": "Tell people to drink water, avoid midday sun, and check on older neighbours.",
        },
        aftereffects=["heat stroke", "water shortage", "power demand failure", "wildfire risk"],
    ),
    ProfilePlugin(
        DisasterType.DROUGHT,
        resources=["food_water_packs", "medical_teams"],
        radius_km=100.0,
        prompts={"allocator": "This is a slow-onset event. Focus on water supply and nutrition, not rescue."},
        aftereffects=["crop failure", "water shortage", "malnutrition", "displacement"],
    ),
]

GENERIC_PLUGIN = ProfilePlugin(
    DisasterType.UNKNOWN,
    resources=["search_rescue_teams", "medical_teams", "food_water_packs", "evacuation_buses",
               "helicopters", "fire_trucks", "heavy_machinery", "rescue_boats"],
    radius_km=10.0,
    prompts={"allocator": "The hazard type is not confirmed. Prefer assessment and medical teams over specialist equipment."},
    aftereffects=[],
)
