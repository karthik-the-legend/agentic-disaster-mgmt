import json
from datetime import datetime
from agents.allocator import AllocatorAgent
from agents.alert_generator import AlertGeneratorAgent
from agents.summarizer import SummarizerAgent
from agents.classifier import ClassifierAgent
from config.schemas import IncidentReport

# Load first 2 incidents for testing
incidents_data = json.load(open("data/mock_incidents.json"))

summarizer = SummarizerAgent()
classifier = ClassifierAgent()
allocator = AllocatorAgent()
alert_gen = AlertGeneratorAgent()

TEST_CASES = [
    ("INC001", "flood — should have rescue_boats, NO fire_trucks"),
    ("INC003", "fire — should have fire_trucks, NO rescue_boats"),
]

for inc_id, description in TEST_CASES:
    inc_data = next(i for i in incidents_data if i["id"] == inc_id)
    inc = IncidentReport(
        **{
            **inc_data,
            "timestamp": datetime.fromisoformat(inc_data["timestamp"].replace("Z", "+00:00")),
        }
    )

    print("=" * 65)
    print(f"TEST: {inc_id} — {description}")
    print("=" * 65)

    # Run all agents
    summary = summarizer.summarize(inc)
    classification = classifier.classify(inc)
    allocation = allocator.allocate(inc, summary, classification)
    alerts = alert_gen.generate(inc, summary, classification, allocation.get("resources", []))

    # Show allocation results
    print("\nRAG similar_found check — see logs above for 'similar_found'")
    print(f"\nRESOURCES ({len(allocation['resources'])} recommended):")
    resource_types = []
    for r in allocation["resources"]:
        print(f"  P{r.priority} | {r.quantity}x {r.resource_type} | radius={r.deploy_radius_km}km")
        resource_types.append(r.resource_type)

    # Validation checks
    print("\nVALIDATION:")
    if inc_id == "INC001":
        has_boats = any("boat" in rt for rt in resource_types)
        no_trucks = not any("fire_truck" in rt for rt in resource_types)
        print(f"  rescue_boats present: {'✅' if has_boats else '❌'}")
        print(f"  no fire_trucks:       {'✅' if no_trucks else '❌'}")
    elif inc_id == "INC003":
        has_trucks = any("fire_truck" in rt for rt in resource_types)
        no_boats = not any("boat" in rt for rt in resource_types)
        print(f"  fire_trucks present:  {'✅' if has_trucks else '❌'}")
        print(f"  no rescue_boats:      {'✅' if no_boats else '❌'}")

    # Show alerts
    print("\nALERTS:")
    print(
        f"  SMS ({len(alerts['alert_sms'])} chars <= 160): {'✅' if len(alerts['alert_sms']) <= 160 else '❌'}"
    )
    print(f"  SMS text: {alerts['alert_sms']}")
    print(
        f"  Social ({len(alerts['alert_social'])} chars <= 280): {'✅' if len(alerts['alert_social']) <= 280 else '❌'}"
    )
    has_hashtag = "#DisasterAlert" in alerts["alert_social"]
    print(f"  Has #DisasterAlert: {'✅' if has_hashtag else '❌'}")
    print()
