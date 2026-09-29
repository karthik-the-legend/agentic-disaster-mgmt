import asyncio
import json
from datetime import datetime
from agents.coordinator import CoordinatorAgent
from config.schemas import IncidentReport

coord = CoordinatorAgent()
incidents_raw = json.load(open("data/mock_incidents.json"))[:5]
incidents = [
    IncidentReport(
        **{**i, "timestamp": datetime.fromisoformat(i["timestamp"].replace("Z", "+00:00"))}
    )
    for i in incidents_raw
]


async def run():
    print("=" * 65)
    print("END-TO-END PIPELINE TEST — 5 Mock Incidents")
    print("=" * 65)

    pkgs = await coord.process_batch(incidents)

    for pkg in pkgs:
        inc = pkg.incident
        print(f"\n{'='*65}")
        print(f"ID: {inc.id} | Type: {inc.disaster_type} | Severity: {inc.severity}")
        print(f"Duration: {pkg.pipeline_duration_seconds}s")
        print(f"Summary:  {'✅' if pkg.summary else '❌ missing'}")
        print(f"Classify: {'✅' if pkg.classification else '❌ missing'}")
        print(f"Resources: {len(pkg.resources)} recommendations")
        print(
            f"SMS ({len(pkg.alert_sms)} chars): {'✅' if len(pkg.alert_sms) <= 160 else '❌ too long'}"
        )
        print(f"SMS text: {pkg.alert_sms}")
        print(
            f"Social:   {'✅' if len(pkg.alert_social) <= 280 else '❌ too long'} ({len(pkg.alert_social)} chars)"
        )
        print(
            f"Official: {'✅' if pkg.alert_official else '❌ missing'} ({len(pkg.alert_official)} chars)"
        )

    print(f"\n{'='*65}")
    print(f"COMPLETE: {len(pkgs)}/5 incidents processed successfully")
    under_15s = all(p.pipeline_duration_seconds < 15 for p in pkgs)
    print(f"Speed:    {'✅' if under_15s else '❌'} all under 15s per incident")
    print("=" * 65)


asyncio.run(run())
