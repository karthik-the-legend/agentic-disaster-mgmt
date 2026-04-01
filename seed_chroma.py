import json
from datetime import datetime
from tools.incident_store import IncidentStore
from config.schemas import IncidentReport

store = IncidentStore()

incidents = json.load(open("data/mock_incidents.json"))
reports = [
    IncidentReport(
        **{**inc, "timestamp": datetime.fromisoformat(inc["timestamp"].replace("Z", "+00:00"))}
    )
    for inc in incidents
]

added = store.add_batch(reports)
print(f"Seeded {added} incidents. Total in store: {store.count()}")

print()
print("Test 1: flood resource allocation")
results = store.search_similar("flood resource allocation boats evacuation", n_results=3)
for r in results:
    dtype = r["metadata"]["disaster_type"]
    loc = r["metadata"]["location"]
    dist = r["distance"]
    print(f"  distance={dist:.3f} | {dtype} | {loc}")

print()
print("Test 2: earthquake Gujarat")
results = store.search_similar("earthquake Gujarat magnitude damage", n_results=3)
for r in results:
    dtype = r["metadata"]["disaster_type"]
    loc = r["metadata"]["location"]
    dist = r["distance"]
    print(f"  distance={dist:.3f} | {dtype} | {loc}")

print()
print("Test 3: flood filter only")
results = store.search_similar("water disaster", n_results=3, disaster_type="flood")
all_flood = all(r["metadata"]["disaster_type"] == "flood" for r in results)
print(f"  All flood? {all_flood}")
