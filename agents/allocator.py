import logging
from config.constants import GROQ_MODEL_SMART as MODEL_SMART
from config.schemas import (
    IncidentReport,
    SummaryResult,
    ClassificationResult,
    ResourceRecommendation,
)
from agents.base import BaseAgent
from tools.incident_store import IncidentStore
from tools.rag_utils import build_citations, evidence_confidence

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """You are a disaster resource allocation specialist.
Based on incident details and historical responses, create a prioritized resource plan.

RESOURCE CATEGORIES (use exact keys):
- medical_teams: Doctors, paramedics, field hospitals
- rescue_boats: Inflatable boats, speedboats for water rescue
- helicopters: Air rescue, supply drops, reconnaissance
- food_water_packs: Emergency food and water supplies (1 pack feeds 100 people)
- evacuation_buses: Each bus carries 50 people
- fire_trucks: Fire suppression, hazmat
- search_rescue_teams: NDRF/SDRF ground search teams
- heavy_machinery: Excavators, cranes for debris removal

RULES:
1. Recommendations must match the disaster type (no rescue_boats for wildfires)
2. Quantities must be realistic given the scale described
3. Priority 1 = deploy immediately, Priority 5 = if situation escalates
4. Use historical data when provided — it reflects what actually worked
5. Most people in the area will not need rescue or evacuation. Do not state how many are affected, displaced or injured unless the incident says so. The only population figure you may quote is the one given
6. Keep each reasoning to one plain sentence

DISCLAIMER: Always include this exact text as "disclaimer":
"These are AI-generated suggestions. Human verification required before deployment."

Respond ONLY with valid JSON:
{
  "resources": [
    {
      "resource_type": "medical_teams",
      "quantity": 8,
      "priority": 1,
      "deploy_radius_km": 15,
      "reasoning": "Triage and first aid at relief camps in the flooded wards"
    }
  ],
  "affected_radius_km": 15.0,
  "total_estimated_affected": 50000,
  "disclaimer": "These are AI-generated suggestions. Human verification required before deployment."
}"""

USER_TEMPLATE = """INCIDENT:
Type: {disaster_type} | Severity: {severity}
Location: {location}
Summary: {summary}
Key Facts: {key_facts}

People in towns inside the area: {population}

CURRENT WEATHER (if available): {weather_context}

HISTORICAL PRECEDENTS (similar past incidents):
{historical_context}

Generate a prioritized resource allocation plan."""


class AllocatorAgent(BaseAgent):
    """
    RAG-powered resource allocation agent.
    Retrieves historical context from ChromaDB before every recommendation.
    """

    def __init__(self):
        super().__init__(name="allocator", model=MODEL_SMART, temperature=0.15)
        self.store = IncidentStore()

    def run(self, input_data: dict) -> dict:
        incident = input_data.get("incident")
        summary = input_data.get("summary")
        classification = input_data.get("classification")
        result = self.allocate(incident, summary, classification)
        return result

    def allocate(
        self,
        incident: IncidentReport,
        summary: SummaryResult | None,
        classification: ClassificationResult | None,
        weather_context: str = "Not available",
        plugin=None,
        population: int | None = None,
    ) -> dict:
        """
        Generate resource plan using RAG historical context.

        Args:
            plugin: Optional DisasterPlugin for this incident's disaster type.
                    When provided, its get_relevant_resources() allowlist is
                    enforced deterministically on the LLM's output — the
                    model is instructed not to suggest irrelevant resource
                    types, but that instruction is never trusted alone.
                    Its get_specific_prompts()["allocator"] text (if any) is
                    appended to the system prompt as domain-specific guidance.

        Returns dict with 'resources' list and 'affected_radius_km'.
        """
        # Step 1: RAG — retrieve similar past incidents (already filtered by
        # evidence threshold and reranked by source reliability in
        # IncidentStore.search_similar — see tools/rag_utils.py)
        query = (
            f"{incident.disaster_type} {incident.location} "
            f"resource allocation {incident.severity}"
        )
        # Same hazard only, and never the bundled sample incidents: they are
        # invented, so they must not pass for evidence.
        similar = self.store.search_similar(
            query,
            n_results=3,
            exclude_id=incident.id,
            disaster_type=str(getattr(incident.disaster_type, "value", incident.disaster_type)),
            include_samples=False,
        )
        historical_context = self._format_historical(similar)
        rag_confidence = evidence_confidence(similar)
        rag_citations = build_citations(similar)

        self.log(
            "rag_retrieved",
            {
                "incident_id": incident.id,
                "similar_found": len(similar),
            },
        )

        # Step 2: Build prompt with context
        prompt = USER_TEMPLATE.format(
            disaster_type=incident.disaster_type,
            severity=incident.severity,
            location=incident.location,
            summary=summary.summary if summary else incident.raw_text[:300],
            key_facts="\n".join(f"- {f}" for f in (summary.key_facts if summary else [])),
            population=f"about {population:,}" if population else "not known",
            weather_context=weather_context,
            historical_context=historical_context,
        )

        system_prompt = SYSTEM_PROMPT
        allowed_resources: set[str] | None = None
        if plugin is not None:
            try:
                allowed_resources = set(plugin.get_relevant_resources())
                plugin_note = plugin.get_specific_prompts().get("allocator")
                if plugin_note:
                    system_prompt = f"{SYSTEM_PROMPT}\n\nDISASTER-SPECIFIC GUIDANCE:\n{plugin_note}"
            except Exception as e:
                self.log("plugin_context_failed", {"error": str(e)}, level="WARNING")

        # Step 3: LLM call
        try:
            raw = self._call_llm(prompt, system_prompt=system_prompt, json_mode=True)
            data = self._parse_json_response(raw)
        except Exception as e:
            self.log("allocate_failed", {"error": str(e)}, level="ERROR")
            baseline = plugin.baseline_resources(incident.severity) if plugin else []
            return {
                "resources": [ResourceRecommendation(**r) for r in baseline],
                "affected_radius_km": 0.0,
                "used_fallback": True,
                "rag_confidence": rag_confidence, "rag_citations": rag_citations,
            }

        # Step 4: Parse ResourceRecommendation objects
        resources = []
        rejected_types = []
        for r in data.get("resources", []):
            try:
                resource_type = r["resource_type"]
                if allowed_resources is not None and resource_type not in allowed_resources:
                    rejected_types.append(resource_type)
                    continue
                resources.append(
                    ResourceRecommendation(
                        resource_type=resource_type,
                        quantity=int(r.get("quantity", 1)),
                        priority=int(r.get("priority", 3)),
                        deploy_radius_km=float(r.get("deploy_radius_km", 10.0)),
                        reasoning=r.get("reasoning", ""),
                    )
                )
            except (KeyError, ValueError):
                continue

        if rejected_types:
            self.log(
                "resources_filtered_by_plugin",
                {"incident_id": incident.id, "rejected": rejected_types},
                level="WARNING",
            )

        # Sort by priority (1 = highest)
        resources.sort(key=lambda x: x.priority)

        return {
            "resources": resources,
            "affected_radius_km": data.get("affected_radius_km", 0.0),
            "total_affected": data.get("total_estimated_affected"),
            "disclaimer": data.get("disclaimer", "AI-generated. Human verification required."),
            "rag_confidence": rag_confidence,
            "rag_citations": rag_citations,
        }

    def _format_historical(self, similar: list[dict]) -> str:
        """Format ChromaDB results as readable historical context for the prompt."""
        if not similar:
            return "No similar past incidents found in database."
        lines = []
        for i, s in enumerate(similar, 1):
            m = s.get("metadata", {})
            lines.append(
                f"Precedent {i} (similarity {1 - s['distance']:.0%}): "
                f"{m.get('disaster_type','?')} in {m.get('location','?')} "
                f"— severity: {m.get('severity','?')}\n"
                f"   Context: {s.get('document','')[:200]}"
            )
        return "\n".join(lines)

    def _build_prompt(self, input_data: dict) -> str:
        return ""  # Built inline in allocate()
