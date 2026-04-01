import requests
import json
import os

OVERPASS_URL = "https://overpass-api.de/api/interpreter"

QUERY = """
[out:json][timeout:60];
node[amenity=hospital](8.0,68.0,37.0,97.0);
out body;
"""

print("Querying Overpass API for India hospitals...")
print("(This may take 15-30 seconds)")

try:
    resp = requests.post(OVERPASS_URL, data={"data": QUERY}, timeout=90)
    resp.raise_for_status()
    data = resp.json()
except Exception as e:
    print(f"Error: {e}")
    exit(1)

elements = data.get("elements", [])
print(f"Raw OSM nodes: {len(elements)}")

features = []
for el in elements:
    tags = el.get("tags", {})
    name = tags.get("name", tags.get("name:en", "Hospital"))
    if not name or name.strip() == "":
        continue
    features.append(
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [el["lon"], el["lat"]]},
            "properties": {
                "name": name,
                "lat": el["lat"],
                "lon": el["lon"],
                "osm_id": el["id"],
                "beds": tags.get("beds", "unknown"),
                "emergency": tags.get("emergency", "unknown"),
                "phone": tags.get("phone", ""),
                "resource_type": "hospital",
            },
        }
    )

geojson = {"type": "FeatureCollection", "features": features}

os.makedirs("data", exist_ok=True)
with open("data/hospitals.geojson", "w", encoding="utf-8") as f:
    json.dump(geojson, f, indent=2, ensure_ascii=False)

print(f"Saved {len(features)} hospitals to data/hospitals.geojson")
if features:
    print(f'First: {features[0]["properties"]["name"]}')
