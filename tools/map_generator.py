import logging
from datetime import datetime, timezone
import folium
from folium import GeoJson, CircleMarker
from folium.plugins import MiniMap, Fullscreen

from config.schemas import IncidentReport, AlertPackage

logger = logging.getLogger(__name__)

# Severity -> visual color mapping
SEVERITY_COLORS = {
    "critical": "#ff2020",
    "high": "#ff7700",
    "medium": "#ffcc00",
    "low": "#00cc44",
}

# Tile layers: CRITICAL/HIGH gets dark dramatic theme, others get clean light theme
TILE_LAYERS = {
    "critical": (
        "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
        "© OpenStreetMap © CartoDB",
    ),
    "high": (
        "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
        "© OpenStreetMap © CartoDB",
    ),
    "medium": (
        "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
        "© OpenStreetMap © CartoDB",
    ),
    "low": (
        "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
        "© OpenStreetMap © CartoDB",
    ),
}


def generate_incident_map(
    incident: IncidentReport,
    zone_geojson: dict | None = None,
    nearby_resources: list[dict] | None = None,
    radius_km: float = 10.0,
) -> str:
    """
    Generate a complete interactive Folium map for one incident.

    Args:
        incident: The IncidentReport to map
        zone_geojson: GeoJSON polygon from zone_mapper (optional)
        nearby_resources: List from resource_finder (optional)
        radius_km: Affected zone radius for display

    Returns:
        HTML string — embed directly in Streamlit with st.components.v1.html()
    """
    if incident.lat is None or incident.lon is None:
        logger.warning(f"Cannot generate map for {incident.id}: no coordinates")
        return _no_coords_html(incident)

    nearby_resources = nearby_resources or []

    # Determine severity string
    sev_str = str(incident.severity).lower()
    if "." in sev_str:
        sev_str = sev_str.split(".")[-1].lower()

    incident_color = SEVERITY_COLORS.get(sev_str, "#ff7700")
    tile_url, tile_attr = TILE_LAYERS.get(sev_str, TILE_LAYERS["medium"])

    # Create map
    m = folium.Map(
        location=[incident.lat, incident.lon],
        zoom_start=10,
        tiles=tile_url,
        attr=tile_attr,
    )

    # Layer 1: Estimated Impact Zone — a geometric buffer/ellipse, NOT an
    # official hazard boundary. The dashed outline signals "approximation".
    if zone_geojson:
        GeoJson(
            zone_geojson,
            name="Estimated Impact Zone (approximation)",
            style_function=lambda x: {
                "fillColor": incident_color,
                "color": incident_color,
                "fillOpacity": 0.15,
                "weight": 2,
                "dashArray": "5 5",
            },
            tooltip=(
                f"ESTIMATED impact zone: {radius_km:.0f}km radius "
                "(geometric approximation, not an official boundary)"
            ),
        ).add_to(m)

    # Layer 2: Incident Epicentre
    CircleMarker(
        location=[incident.lat, incident.lon],
        radius=12,
        color=incident_color,
        fill=True,
        fill_color=incident_color,
        fill_opacity=0.9,
        weight=3,
        popup=folium.Popup(_incident_popup_html(incident), max_width=320),
        tooltip=f"INCIDENT: {incident.title[:50]}",
    ).add_to(m)

    # Layer 3: Nearby Hospitals
    hospitals = [r for r in nearby_resources if r.get("resource_type") == "hospital"]
    for hosp in hospitals[:5]:
        CircleMarker(
            location=[hosp["lat"], hosp["lon"]],
            radius=7,
            color="#1e90ff",
            fill=True,
            fill_color="#1e90ff",
            fill_opacity=0.8,
            popup=folium.Popup(_resource_popup_html(hosp, "Hospital"), max_width=250),
            tooltip=f"Hospital: {hosp['name'][:30]} ({hosp['distance_km']}km)",
        ).add_to(m)

    # Layer 4: NDRF Bases
    ndrf_bases = [r for r in nearby_resources if r.get("resource_type") == "ndrf_base"]
    for base in ndrf_bases[:3]:
        CircleMarker(
            location=[base["lat"], base["lon"]],
            radius=9,
            color="#1a6b3a",
            fill=True,
            fill_color="#1a6b3a",
            fill_opacity=0.85,
            popup=folium.Popup(_resource_popup_html(base, "NDRF Base"), max_width=250),
            tooltip=f"NDRF: {base['name'][:30]} ({base['distance_km']}km)",
        ).add_to(m)

    # Layer 5: Legend / Info control
    legend_html = _legend_html(incident, len(hospitals), len(ndrf_bases), radius_km)
    m.get_root().html.add_child(folium.Element(legend_html))

    # Plugins
    MiniMap(toggle_display=True, position="bottomleft").add_to(m)
    Fullscreen(position="topleft").add_to(m)
    folium.LayerControl(position="topright").add_to(m)

    logger.info(
        f"Map generated: {incident.id} | {len(hospitals)} hospitals | {len(ndrf_bases)} NDRF bases"
    )
    return m._repr_html_()


def generate_from_package(pkg: AlertPackage, nearby_resources: list[dict] | None = None) -> str:
    """Generate map directly from a complete AlertPackage."""
    return generate_incident_map(
        incident=pkg.incident,
        zone_geojson=pkg.impact_zone_geojson,
        nearby_resources=nearby_resources,
        radius_km=pkg.affected_radius_km,
    )


# ─────────────────────────────────────────────────────────────────────────────
# HTML POPUP BUILDERS
# ─────────────────────────────────────────────────────────────────────────────


def _incident_popup_html(incident: IncidentReport) -> str:
    sev_colors = {"critical": "#ff2020", "high": "#ff7700", "medium": "#ffcc00", "low": "#00cc44"}
    sev = str(incident.severity).lower()
    if "." in sev:
        sev = sev.split(".")[-1].lower()
    color = sev_colors.get(sev, "#ff7700")
    ts = incident.timestamp.strftime("%d %b %Y %H:%M UTC")
    dtype = str(incident.disaster_type).upper()
    if "." in dtype:
        dtype = dtype.split(".")[-1].upper()
    return f"""
    <div style="font-family:monospace;font-size:12px;min-width:280px">
      <div style="background:{color};color:white;padding:6px 10px;border-radius:3px 3px 0 0;font-weight:bold">
        ALERT: {sev.upper()} -- {dtype}
      </div>
      <div style="padding:10px;background:#fff;border:1px solid {color}">
        <b>{incident.title[:80]}</b><br>
        <span style="color:#666">
        Location: {incident.location}<br>
        Time: {ts}<br>
        ID: {incident.id}<br>
        Source: {incident.source}</span>
      </div>
    </div>"""


def _resource_popup_html(resource: dict, label: str) -> str:
    status = resource.get("operational_status", "UNKNOWN")
    return f"""
    <div style="font-family:monospace;font-size:12px">
      <b>{label}: {resource['name'][:50]}</b><br>
      <span style="color:#444">
        Straight-line distance: <b>{resource['distance_km']} km</b><br>
        Est. travel time: ~{resource['travel_time_min']} min
        (straight-line ÷ avg 40km/h — NOT road-routed, may be inaccurate)<br>
        Type: {resource['resource_type'].replace('_',' ').title()}<br>
        Operational status: <b>{status}</b> (OSM location data only, not a live feed)
      </span>
    </div>"""


def _legend_html(
    incident: IncidentReport, hosp_count: int, ndrf_count: int, radius_km: float
) -> str:
    sev = str(incident.severity).upper()
    if "." in sev:
        sev = sev.split(".")[-1].upper()
    gen_time = datetime.now(timezone.utc).strftime("%H:%M UTC")
    return f"""
    <div style="position:fixed;bottom:30px;right:10px;z-index:1000;background:rgba(0,0,0,0.8);
                color:white;padding:12px 16px;border-radius:4px;font-family:monospace;font-size:11px">
      <div style="margin-bottom:6px;font-weight:bold">ADMS Live Map</div>
      <div>ID: {incident.id}</div>
      <div>Severity: {sev}</div>
      <div>Zone: ~{radius_km:.0f}km radius (ESTIMATED, not official)</div>
      <div>Hospitals: {hosp_count} nearby (status: unknown)</div>
      <div>NDRF: {ndrf_count} nearby (status: unknown)</div>
      <hr style="border-color:#444;margin:6px 0">
      <div style="color:#888">AI-generated draft. Verify before deployment.</div>
      <div style="color:#555">Generated: {gen_time}</div>
    </div>"""


def _no_coords_html(incident: IncidentReport) -> str:
    return f"""<div style="padding:20px;font-family:monospace;background:#1a0a2a;color:#d4a8f5">
    <h3>No Coordinates -- Map Unavailable</h3>
    <p>Incident {incident.id} has no geocoded location.</p>
    <p>Geocode '{incident.location}' to enable mapping.</p>
    </div>"""
