from agents.react_coordinator import ReActCoordinator

agent = ReActCoordinator()

print("=" * 65)
print("TEST 1: Latest M6+ earthquake + response actions")
print("=" * 65)

result = agent.run(
    "What is the latest earthquake above magnitude 6.0? "
    "Find similar past incidents, then suggest immediate response actions."
)

print("\n=== TOOL CALLS MADE ===")
for step in result["steps"]:
    print(f"  Tool:  {step['tool']}")
    print(f"  Input: {str(step['input'])[:80]}")
    print()

print("=== FINAL ANSWER ===")
print(result["answer"])
print(f"\nTotal tool calls: {result.get('tool_calls', 0)}")
print(f"Min 2 tool calls: {'✅' if result.get('tool_calls', 0) >= 2 else '❌'}")

print("\n" + "=" * 65)
print("TEST 2: Flood news in India + resource needs")
print("=" * 65)

result2 = agent.run(
    "Find similar past flood incidents in India and assess the resource needs based on historical data."
)

print(f"\nTool calls: {result2.get('tool_calls', 0)}")
print(f"Min 2 tool calls: {'✅' if result2.get('tool_calls', 0) >= 2 else '❌'}")
print("\n=== FINAL ANSWER ===")
print(result2["answer"])
