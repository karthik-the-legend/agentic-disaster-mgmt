import json
from datetime import datetime
from config.schemas import IncidentReport
from tools.zone_mapper import zone_from_incident
from tools.resource_finder import find_nearest_resources
from tools.map_generator import generate_incident_map

# Load Chennai flood incident
inc_data = json.load(open("data/mock_incidents.json"))[0]
inc = IncidentReport(
    **{
        **inc_data,
        "timestamp": datetime.fromisoformat(inc_data["timestamp"].replace("Z", "+00:00")),
    }
)

print(f"Generating map for: {inc.title}")

# Generate zone
zone_geojson, radius = zone_from_incident(inc)
print(f"Zone radius: {radius:.1f}km")

# Find resources
resources = find_nearest_resources(inc.lat, inc.lon, radius_km=30)
print(f"Resources found: {len(resources)}")

# Generate map
html_string = generate_incident_map(inc, zone_geojson, resources, radius)

# Save to file
with open("data/test_map.html", "w", encoding="utf-8") as f:
    f.write(html_string)

print(f"Map generated: {len(html_string):,} characters")
print("Open data/test_map.html in your browser to inspect!")
print()

hospitals = [r for r in resources if r["resource_type"] == "hospital"]
ndrf = [r for r in resources if r["resource_type"] == "ndrf_base"]
print(f"  Hospitals on map: {len(hospitals)}")
print(f"  NDRF bases on map: {len(ndrf)}")
print()
print("Checklist:")
print(f"  HTML generated:   {'YES' if len(html_string) > 10000 else 'NO'}")
print(f"  Zone included:    {'YES' if zone_geojson else 'NO'}")
print(f"  Resources shown:  {'YES' if resources else 'NO'}")
