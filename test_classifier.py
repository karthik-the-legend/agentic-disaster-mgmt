import json
from datetime import datetime
from agents.classifier import ClassifierAgent
from config.schemas import IncidentReport

agent = ClassifierAgent()
incidents = json.load(open("data/mock_incidents.json"))

print("=" * 70)
print("CLASSIFIER AGENT TEST — All 10 Mock Incidents")
print("=" * 70)

correct = 0
total = 0

for inc_data in incidents:
    inc = IncidentReport(
        **{
            **inc_data,
            "timestamp": datetime.fromisoformat(inc_data["timestamp"].replace("Z", "+00:00")),
        }
    )
    result = agent.classify(inc)
    total += 1

    if result:
        expected = inc_data["disaster_type"]
        got = (
            result.primary_type
            if isinstance(result.primary_type, str)
            else result.primary_type.value
        )
        match = "✅" if got == expected else "❌"
        if got == expected:
            correct += 1

        secondary = result.secondary_type
        if secondary:
            secondary = secondary if isinstance(secondary, str) else secondary.value

        print(f"\n{match} {inc.id} | Expected: {expected} | Got: {got}")
        print(f"   Confidence: {result.confidence:.2f} | Review: {result.needs_human_review}")
        if secondary:
            print(f"   Secondary: {secondary}")
    else:
        print(f"\n❌ {inc.id} — FAILED")

print("\n" + "=" * 70)
print(f"ACCURACY: {correct}/{total} correct ({correct/total*100:.0f}%)")
print("=" * 70)
print("\nCOMPOUND EVENT CHECK:")
print("INC010 (Andaman tsunami) should have secondary=earthquake")
