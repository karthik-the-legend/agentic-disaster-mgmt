from tools.resource_finder import find_nearest_resources

print("=" * 60)
print("RESOURCE FINDER TEST — Chennai Flood Incident")
print("=" * 60)

results = find_nearest_resources(13.0067, 80.2206, radius_km=20, resource_type="all")
print(f"\nFound {len(results)} resources within 20km of incident")

for r in results[:5]:
    print(f"\n  [{r['resource_type']}] {r['name'][:50]}")
    print(f"    Distance: {r['distance_km']}km | ETA: {r['travel_time_min']} min")

print("\n" + "=" * 60)
print("NDRF BASES NEAR BHUJ EARTHQUAKE")
print("=" * 60)
ndrf_results = find_nearest_resources(23.2420, 69.6669, radius_km=200, resource_type="ndrf_base")
print(f"\nFound {len(ndrf_results)} NDRF bases within 200km")
for r in ndrf_results[:3]:
    print(f"  {r['name'][:50]} — {r['distance_km']}km ({r['travel_time_min']} min)")
