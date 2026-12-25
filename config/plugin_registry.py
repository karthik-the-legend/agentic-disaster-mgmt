from agents.plugins.base import DisasterPlugin
from agents.plugins.flood import FloodPlugin
from agents.plugins.earthquake import EarthquakePlugin
from agents.plugins.fire import FirePlugin
from agents.plugins.profiles import GENERIC_PLUGIN, PROFILE_PLUGINS

# Registry maps disaster type string -> plugin instance
_REGISTRY: dict[str, DisasterPlugin] = {
    "flood": FloodPlugin(),
    "earthquake": EarthquakePlugin(),
    "fire": FirePlugin(),
    **{p.disaster_type.value: p for p in PROFILE_PLUGINS},
}

# Unknown types get a plugin that allows every resource. This used to be
# FloodPlugin, which silently stripped fire trucks and heavy machinery from
# the plan for any incident whose type had not been identified yet.
_DEFAULT_PLUGIN = GENERIC_PLUGIN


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
    See agents/plugins/profiles.py for the declarative form.

    Args:
        disaster_type: String key e.g. "cyclone"
        plugin: DisasterPlugin subclass instance
    """
    _REGISTRY[disaster_type.lower()] = plugin
