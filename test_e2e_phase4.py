import asyncio
import json
from datetime import datetime, timezone
from agents.coordinator import CoordinatorAgent
from config.schemas import IncidentReport

coord = CoordinatorAgent()

raw = json.load(open('data/mock_incidents.json'))
test_incidents = [raw[0], raw[1], raw[2]]  # flood, earthquake, fire

incidents = [
    IncidentReport(**{
        **i,
        'timestamp': datetime.fromisoformat(i['timestamp'].replace('Z', '+00:00'))
    })
    for i in test_incidents
]

async def run():
    print("=" * 60)
    print("PHASE 4 END-TO-END TEST — 3 Disaster Types")
    print("=" * 60)

    pkgs = await coord.process_batch(incidents)

    all_pass = True
    for pkg in pkgs:
        inc = pkg.incident
        dtype = str(inc.disaster_type).upper()
        if "." in dtype:
            dtype = dtype.split(".")[-1].upper()

        print(f"\n{'='*60}")
        print(f"{inc.id} ({dtype})")
        print(f"{'='*60}")

        checks = {
            "IncidentReport (lat/lon)": inc.lat is not None and inc.lon is not None,
            "Summary generated":        pkg.summary is not None,
            "Classification done":      pkg.classification is not None,
            "Resources recommended":    len(pkg.resources) >= 1,
            "SMS <= 160 chars":         len(pkg.alert_sms) <= 160,
            "Social <= 280 chars":      len(pkg.alert_social) <= 280,
            "Zone created":             pkg.impact_zone_geojson is not None,
            "Map HTML generated":       bool(pkg.map_html),
            "Duration < 20s":           (pkg.pipeline_duration_seconds or 99) < 20,
        }

        for check, result in checks.items():
            icon = "✅" if result else "❌"
            print(f"  {icon} {check}")
            if not result:
                all_pass = False

        if pkg.summary:
            facts = len(pkg.summary.key_facts)
            print(f"     Key facts: {facts}")
        if pkg.classification:
            print(f"     Confidence: {pkg.classification.confidence:.2f}")
        print(f"     Resources: {len(pkg.resources)}")
        print(f"     SMS: {pkg.alert_sms[:70]}...")
        print(f"     Zone radius: {pkg.affected_radius_km:.1f}km")
        if pkg.map_html:
            print(f"     Map size: {len(pkg.map_html):,} chars")
        print(f"     Duration: {pkg.pipeline_duration_seconds}s")

        # Save map to file
        if pkg.map_html:
            path = f"data/{inc.id}_map.html"
            with open(path, 'w', encoding='utf-8') as f:
                f.write(pkg.map_html)
            print(f"     Map saved: {path}")

    print(f"\n{'='*60}")
    print(f"RESULT: {'ALL CHECKS PASSED' if all_pass else 'SOME CHECKS FAILED'}")
    print(f"{'='*60}")

asyncio.run(run())