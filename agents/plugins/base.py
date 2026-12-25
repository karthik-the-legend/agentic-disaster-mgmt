from abc import ABC, abstractmethod
from config.constants import DisasterType

# Starting quantities used only when no AI plan is available. These are
# generic planning placeholders, not doctrine: the plan labels them as such.
_BASELINE_BY_SEVERITY = {"low": 1, "medium": 2, "high": 5, "critical": 10}
_BASELINE_FACTOR = {"food_water_packs": 20, "evacuation_buses": 2, "helicopters": 0.4, "heavy_machinery": 0.6}


class DisasterPlugin(ABC):
    """
    Abstract base for all disaster type plugins.

    Subclass this to add a new disaster type to the system.
    Register the subclass in config/plugin_registry.py.

    No changes to the core pipeline (coordinator.py) are ever needed.
    """

    @property
    @abstractmethod
    def disaster_type(self) -> DisasterType:
        """The DisasterType this plugin handles."""
        pass

    @abstractmethod
    def get_specific_prompts(self) -> dict[str, str]:
        """
        Returns domain-specific prompt additions for each agent.
        Keys: "summarizer", "classifier", "allocator", "alert_generator"
        Values: Additional context string injected into that agent's prompt.
        """
        pass

    @abstractmethod
    def get_relevant_resources(self) -> list[str]:
        """
        Returns the list of resource types relevant to this disaster.
        The Allocator will ONLY suggest resources from this list.
        """
        pass

    @abstractmethod
    def get_geo_parameters(self) -> dict:
        """
        Returns geospatial parameters for impact zone calculation.

        Must include:
          - default_radius_km: float
          - radius_formula: str
          - shape: "circle" | "ellipse" | "polygon"
        """
        pass

    def get_aftereffects(self) -> list[str]:
        """
        Optional: secondary hazards to monitor after this disaster.
        Override in subclasses. Default: empty list.
        """
        return []

    def validate(self, incident) -> list[str]:
        """
        Optional: disaster-specific self-consistency checks on an
        IncidentReport. Returns a list of human-readable warning strings
        (empty = no concerns) — never raises, never blocks the pipeline.
        These feed into the human-review gate (tools/human_review.py) as
        additional context, not a hard failure.

        Override in subclasses for type-specific checks (e.g. "no
        magnitude found in an earthquake report"). Default: no checks.
        """
        return []

    def baseline_resources(self, severity: str) -> list[dict]:
        """
        Deterministic resource plan for when the LLM is unavailable: the four
        most relevant resource types, scaled only by severity.
        """
        base = _BASELINE_BY_SEVERITY.get(str(severity), 2)
        radius = float(self.get_geo_parameters().get("default_radius_km", 10.0))
        return [
            {
                "resource_type": r,
                "quantity": max(1, round(base * _BASELINE_FACTOR.get(r, 1))),
                "priority": i + 1,
                "deploy_radius_km": radius,
                "reasoning": "Generic planning baseline scaled by severity only. No AI analysis was available.",
                "origin": "baseline",
            }
            for i, r in enumerate(self.get_relevant_resources()[:4])
        ]
