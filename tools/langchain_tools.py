import json
from langchain.tools import tool

from tools.usgs_fetcher import USGSFetcher
from tools.news_fetcher import NewsFetcher
from tools.geocoder import geocode
from tools.incident_store import IncidentStore
from tools.geo_utils import create_buffer_zone
from tools.normalizer import normalize

_usgs = USGSFetcher()
_news = NewsFetcher()
_store = IncidentStore()


@tool
def fetch_recent_earthquakes(min_magnitude: str = "5.0") -> str:
    """
    Fetches recent earthquake events from the USGS Hazards API.
    Use when asked about recent seismic activity or earthquake alerts.
    Returns JSON list of earthquakes with magnitude, place, coordinates and time.
    Args:
        min_magnitude: Minimum Richter magnitude as a string e.g. 5.0 or 6.0
    """
    try:
        mag = float(min_magnitude)
    except (ValueError, TypeError):
        mag = 5.0
    incidents = _usgs.fetch_recent(min_magnitude=mag, hours_back=48)
    if not incidents:
        return json.dumps({"message": f"No earthquakes >= M{mag} in last 48 hours"})
    return json.dumps(
        [
            {
                "id": i.id,
                "title": i.title,
                "severity": str(i.severity),
                "lat": i.lat,
                "lon": i.lon,
                "time": i.timestamp.isoformat(),
            }
            for i in incidents
        ],
        indent=2,
    )


@tool
def fetch_disaster_news(keywords: str = "flood earthquake fire") -> str:
    """
    Fetches recent disaster-related news articles from NewsAPI.
    Use when asked about recent disaster news or a specific disaster type.
    If results are empty, use search_similar_incidents instead.
    Returns JSON list of articles with title, source, relevance score.
    Args:
        keywords: Space-separated disaster keywords e.g. flood or earthquake fire
    """
    kw_list = keywords.replace(",", " ").split()
    items = _news.fetch(keywords=kw_list, page_size=10)
    if not items:
        return json.dumps(
            {"message": "No recent news found. Use search_similar_incidents for historical data."}
        )
    return json.dumps(
        [
            {
                "title": i.title,
                "source": i.source_name,
                "relevance": i.relevance_score,
                "published": i.published_at.isoformat(),
            }
            for i in items
        ],
        indent=2,
    )


@tool
def geocode_location(location_name: str) -> str:
    """
    Converts a location name string to GPS coordinates (latitude, longitude).

    Use this tool when you need to:
    - Find coordinates for an incident location
    - Convert city names like Chennai or Bhuj Gujarat to lat/lon
    - Determine where to centre a geospatial analysis

    Returns a JSON object with lat, lon, or a not_found message.

    Args:
        location_name: Human-readable location string (city, district, country)
    """
    result = geocode(location_name)
    if result:
        return json.dumps({"location": location_name, "lat": result[0], "lon": result[1]})
    return json.dumps({"location": location_name, "error": "Could not geocode this location"})


@tool
def search_similar_incidents(query: str, n_results: int = 3) -> str:
    """
    Performs semantic similarity search over the historical incident database.

    Use this tool when you need to:
    - Find past incidents similar to a current event
    - Retrieve historical resource deployment data
    - Understand how similar disasters were handled before

    Returns JSON list of similar incidents ranked by semantic similarity.
    Distance closer to 0.0 means more similar.

    Args:
        query: Natural language description of what you are looking for
               e.g. flood resource allocation boats Gujarat
        n_results: Number of similar incidents to return (default 3)
    """
    results = _store.search_similar(query, n_results=n_results)
    return json.dumps(results, indent=2)


@tool
def calculate_impact_zone(coordinates_and_radius: str = "13.08,80.27,10") -> str:
    """
    Creates a circular impact zone polygon around an incident location.
    Use when you need to determine the geographic area affected by a disaster.
    Returns a GeoJSON polygon representing the impact zone.
    Args:
        coordinates_and_radius: Comma-separated lat,lon,radius_km e.g. 13.08,80.27,10
    """
    try:
        parts = [p.strip() for p in coordinates_and_radius.split(",")]
        lat, lon, radius_km = float(parts[0]), float(parts[1]), float(parts[2])
    except Exception:
        return json.dumps(
            {"error": "Invalid input. Use format: lat,lon,radius_km e.g. 13.08,80.27,10"}
        )
    zone = create_buffer_zone(lat, lon, radius_km)
    return json.dumps(
        {
            "type": "impact_zone",
            "centre": {"lat": lat, "lon": lon},
            "radius_km": radius_km,
            "geojson": zone,
        }
    )


@tool
def process_incident_text(incident_text: str, location: str = "") -> str:
    """
    Normalizes a raw disaster alert text into a structured IncidentReport.

    Use this tool to:
    - Parse and structure any unformatted disaster alert
    - Convert raw news text into a processable incident
    - Prepare text for the full agent pipeline

    Returns a JSON IncidentReport with disaster_type, severity, and location.

    Args:
        incident_text: Raw text of the disaster alert or news article
        location: Optional location string to associate with the incident
    """
    raw = {"text": incident_text, "location": location}
    incident = normalize(raw, "manual")
    if incident:
        return json.dumps(
            {
                "id": incident.id,
                "disaster_type": str(incident.disaster_type),
                "severity": str(incident.severity),
                "location": incident.location,
            }
        )
    return json.dumps({"error": "Could not parse incident text"})


# Export all tools as a list for the ReActCoordinator
ALL_TOOLS = [
    fetch_recent_earthquakes,
    fetch_disaster_news,
    geocode_location,
    search_similar_incidents,
    calculate_impact_zone,
    process_incident_text,
]
