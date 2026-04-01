import json
import os

# Real NDRF battalion locations from ndrf.gov.in
NDRF_BASES = [
    {
        "name": "1st BN NDRF Guwahati",
        "lat": 26.144,
        "lon": 91.736,
        "region": "Northeast",
        "teams": 12,
    },
    {"name": "2nd BN NDRF Kolkata", "lat": 22.572, "lon": 88.364, "region": "East", "teams": 12},
    {
        "name": "3rd BN NDRF Mundali (Odisha)",
        "lat": 20.296,
        "lon": 85.822,
        "region": "East Coast",
        "teams": 12,
    },
    {
        "name": "4th BN NDRF Arrakonam (Tamil Nadu)",
        "lat": 13.083,
        "lon": 79.769,
        "region": "South",
        "teams": 12,
    },
    {"name": "5th BN NDRF Pune", "lat": 18.520, "lon": 73.856, "region": "West", "teams": 12},
    {
        "name": "6th BN NDRF Vadodara (Gujarat)",
        "lat": 22.307,
        "lon": 73.181,
        "region": "West",
        "teams": 12,
    },
    {
        "name": "7th BN NDRF Bhatinda (Punjab)",
        "lat": 30.210,
        "lon": 74.944,
        "region": "North",
        "teams": 12,
    },
    {
        "name": "8th BN NDRF Ghaziabad (UP)",
        "lat": 28.665,
        "lon": 77.435,
        "region": "North",
        "teams": 12,
    },
    {"name": "9th BN NDRF Patna", "lat": 25.594, "lon": 85.137, "region": "North", "teams": 12},
    {
        "name": "10th BN NDRF Vijayawada (AP)",
        "lat": 16.508,
        "lon": 80.632,
        "region": "South",
        "teams": 12,
    },
]

features = [
    {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [b["lon"], b["lat"]]},
        "properties": {
            "name": b["name"],
            "lat": b["lat"],
            "lon": b["lon"],
            "region": b["region"],
            "teams": b["teams"],
            "resource_type": "ndrf_base",
        },
    }
    for b in NDRF_BASES
]

geojson = {"type": "FeatureCollection", "features": features}

os.makedirs("data", exist_ok=True)
with open("data/ndrf_bases.geojson", "w") as f:
    json.dump(geojson, f, indent=2)

print(f"Created data/ndrf_bases.geojson with {len(features)} NDRF bases")
for b in NDRF_BASES:
    print(f"  - {b['name']} ({b['region']})")
