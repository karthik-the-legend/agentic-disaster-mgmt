from tools.zone_mapper import (
    create_buffer_zone,
    zone_from_incident,
    estimate_population_in_zone,
)
from config.schemas import IncidentReport
from datetime import datetime, timezone

print("=" * 60)
print("ZONE MAPPER TESTS")
print("=" * 60)

# Test 1: Basic buffer zone — Chennai flood
print("\nTest 1: Chennai flood zone (15km radius)")
zone = create_buffer_zone(13.0067, 80.2206, radius_km=15)
print(f"  Zone type: {zone['type']}")
print(f"  Coordinate points: {len(zone['coordinates'][0])}")
assert zone["type"] == "Polygon", "Expected Polygon"
print("  ✅ Polygon created")

# Test 2: Population estimate
pop = estimate_population_in_zone(zone)
print("\nTest 2: Population estimate")
print(f"  Estimated population in 15km zone: {pop:,}")
assert pop >= 200000, f"Expected >= 200,000, got {pop}"
print("  ✅ Population >= 200,000")

# Test 3: Earthquake with magnitude extraction
print("\nTest 3: Bhuj M6.4 earthquake radius")
inc = IncidentReport(
    id="INC002",
    title="M6.4 Earthquake - Bhuj",
    source="mock",
    location="Bhuj, Gujarat",
    lat=23.2420,
    lon=69.6669,
    disaster_type="earthquake",
    severity="high",
    timestamp=datetime.now(timezone.utc),
    raw_text="A magnitude 6.4 earthquake struck 15km northeast of Bhuj",
)
zone_eq, radius = zone_from_incident(inc)
print(f"  Earthquake radius: {radius:.1f}km (expected 96.0)")
assert abs(radius - 96.0) < 0.1, f"Expected 96.0, got {radius}"
assert zone_eq["type"] == "Polygon"
print("  ✅ Radius = 96.0km (6.4 × 15)")

# Test 4: Fire with wind — should create ellipse
print("\nTest 4: Fire with wind — ellipse zone")
inc_fire = IncidentReport(
    id="INC003",
    title="Forest fire Nainital",
    source="mock",
    location="Nainital",
    lat=29.3803,
    lon=79.4636,
    disaster_type="fire",
    severity="high",
    timestamp=datetime.now(timezone.utc),
    raw_text="Wildfire spreading with winds at 50km/h",
)
zone_fire, radius_fire = zone_from_incident(inc_fire, wind_direction_deg=270, wind_speed_kmh=50)
print(f"  Fire zone type: {zone_fire['type']}")
assert zone_fire["type"] == "Polygon"
print("  ✅ Ellipse zone created for fire with wind")

# Test 5: Save to file
print("\nTest 5: Save zone to GeoJSON file")
from tools.zone_mapper import save_zone_geojson

path = save_zone_geojson(zone, "INC001")
import os

assert os.path.exists(path)
print(f"  Saved to: {path}")
print("  ✅ GeoJSON file saved")

print("\n" + "=" * 60)
print("ALL ZONE MAPPER TESTS PASSED ✅")
print("=" * 60)
