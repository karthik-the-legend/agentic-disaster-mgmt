import json
from datetime import datetime
from agents.summarizer import SummarizerAgent
from config.schemas import IncidentReport

agent = SummarizerAgent()
incidents = json.load(open("data/mock_incidents.json"))

print("=" * 60)
print("SUMMARIZER AGENT TEST — All 10 Mock Incidents")
print("=" * 60)

for inc_data in incidents:
    inc = IncidentReport(
        **{
            **inc_data,
            "timestamp": datetime.fromisoformat(inc_data["timestamp"].replace("Z", "+00:00")),
        }
    )
    result = agent.summarize(inc)
    if result:
        print(f"\nID: {inc.id} | Type: {inc.disaster_type} | Expected Risk: {inc.severity}")
        print(f"Risk:    {result.immediate_risk}")
        print(f"Summary: {result.summary[:150]}...")
        print(f"Facts:   {len(result.key_facts)} extracted")
        for fact in result.key_facts:
            print(f"  - {fact}")
    else:
        print(f"\nID: {inc.id} — FAILED to summarize")

print("\n" + "=" * 60)
print("HALLUCINATION CHECK: Read each summary above carefully.")
print("Confirm no invented numbers, locations, or casualty figures.")
print("=" * 60)
