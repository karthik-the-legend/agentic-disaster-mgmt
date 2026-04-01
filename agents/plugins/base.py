from abc import ABC, abstractmethod
from config.constants import DisasterType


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
