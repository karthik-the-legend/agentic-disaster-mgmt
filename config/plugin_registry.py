from agents.plugins.base import DisasterPlugin
from agents.plugins.flood import FloodPlugin
from agents.plugins.earthquake import EarthquakePlugin
from agents.plugins.fire import FirePlugin

# Registry maps disaster type string -> plugin instance
_REGISTRY: dict[str, DisasterPlugin] = {
    "flood":      FloodPlugin(),
    "earthquake": EarthquakePlugin(),
    "fire":       FirePlugin(),
}

# Default plugin for unknown/unregistered types
_DEFAULT_PLUGIN = FloodPlugin()


def get_plugin(disaster_type: str) -> DisasterPlugin:
    """
    Get the plugin for a given disaster type string.
    Returns default plugin if type not registered.

    Args:
        disaster_type: e.g. "flood", "earthquake", "fire"

    Returns:
        DisasterPlugin instance for that type.
    """
    return _REGISTRY.get(disaster_type.lower(), _DEFAULT_PLUGIN)


def list_plugins() -> list[str]:
    """Return all registered disaster type names."""
    return list(_REGISTRY.keys())


def register_plugin(disaster_type: str, plugin: DisasterPlugin) -> None:
    """
    Register a new plugin at runtime.
    Use this to add Cyclone, Tsunami, Landslide plugins later.

    Args:
        disaster_type: String key e.g. "cyclone"
        plugin: DisasterPlugin subclass instance
    """
    _REGISTRY[disaster_type.lower()] = plugin