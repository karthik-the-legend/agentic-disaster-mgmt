import asyncio
import logging
import time
from typing import AsyncIterator, Awaitable, Callable, Optional

from tools.weather_fetcher import WeatherFetcher
from tools.places import population_in_zone
from tools.zone_mapper import zone_from_incident
from tools.resource_finder import find_nearest_resources
from tools.map_generator import generate_incident_map
from tools.severity_engine import reconcile_severity
from tools.human_review import evaluate_review_requirement
from tools.claim_validator import validate_summary_claims
from tools.alert_safety_gate import evaluate_broadcast_readiness

from config.constants import DisasterType, score_to_confidence_level, ConfidenceLevel, LOCATION_SOURCE_CONFIDENCE
from config.schemas import (
    IncidentReport,
    AlertPackage,
    PopulationEstimate,
    GeospatialProvenance,
    VulnerabilityAssessment,
    AgentExecutionRecord,
)
from agents.base import BaseAgent
from agents.summarizer import SummarizerAgent
from agents.classifier import ClassifierAgent
from agents.allocator import AllocatorAgent
from agents.alert_generator import AlertGeneratorAgent
from tools.incident_store import IncidentStore
from tools.geocoder import enrich_incident_coordinates
from config.plugin_registry import get_plugin

logger = logging.getLogger(__name__)

# Called as (step, state, detail); state is "running" | "done" | "degraded".
ProgressCallback = Callable[[str, str, str], Awaitable[None]]


async def _ignore_progress(step: str, state: str, detail: str = "") -> None:
    pass


class CoordinatorAgent(BaseAgent):
    """
    Orchestrates the full disaster response pipeline.

    Pipeline (per incident):
      1. Geocode location (if no coordinates)
      2. Load disaster plugin based on type
      3. PARALLEL: Summarize + Classify concurrently
      4. Allocate resources (RAG-powered)
      5. Generate 3-format alert
      6. Assemble AlertPackage
      7. Store enriched incident in ChromaDB

    Error isolation: if any single agent fails, pipeline continues
    with degraded output rather than crashing.
    """

    def __init__(self):
        super().__init__(name="coordinator")
        self.summarizer = SummarizerAgent()
        self.classifier = ClassifierAgent()
        self.allocator = AllocatorAgent()
        self.alert_gen = AlertGeneratorAgent()
        self.store = IncidentStore()
        self.weather_fetcher = WeatherFetcher()

    @staticmethod
    def _exec_record(
        agent: str, model: str | None, duration_s: float, success: bool, error: str | None = None
    ) -> AgentExecutionRecord:
        """Build one observability entry — see AgentExecutionRecord."""
        return AgentExecutionRecord(
            agent=agent, model=model, duration_s=duration_s, success=success, error=error
        )

    def run(self, input_data: dict) -> dict:
        """Sync wrapper — runs the async pipeline in a new event loop."""
        incident = input_data.get("incident")
        if not incident:
            return {"error": "No incident provided"}
        pkg = asyncio.run(self.process_incident(incident))
        return pkg.dict() if pkg else {}

    async def process_incident(
        self, incident: IncidentReport, on_progress: Optional[ProgressCallback] = None
    ) -> AlertPackage | None:
        """
        Async pipeline — runs Summarizer and Classifier in parallel.
        Returns complete AlertPackage or None on total failure.

        Network and geometry work runs in worker threads: this coroutine
        shares its event loop with the web server, which used to freeze for
        every connected client while an incident was being analysed.
        """
        progress = on_progress or _ignore_progress
        start_time = time.time()
        self.log(
            "pipeline_start", {"incident_id": incident.id, "type": str(incident.disaster_type)}
        )

        pkg = AlertPackage(incident_id=incident.id, incident=incident)

        # Step 1: Enrich coordinates + resolve source reliability
        await progress("locate", "running", "")
        try:
            await asyncio.to_thread(enrich_incident_coordinates, incident)
        except Exception as e:
            self.log("geocode_failed", {"error": str(e)}, level="WARNING")
        if incident.source_reliability is None:
            incident.apply_source_reliability()

        # Step 1b: Fetch weather context (once — reused for allocation AND
        # for the fire wind-ellipse zone below; keep the object, not just
        # its prompt string, so wind_speed/direction survive past this step)
        weather_context = "Not available"
        weather = None
        try:
            weather = await asyncio.to_thread(self.weather_fetcher.fetch_for_incident, incident)
            if weather:
                weather_context = weather.to_prompt_string()
                pkg.weather = weather
        except Exception as e:
            self.log("weather_fetch_failed", {"error": str(e)}, level="WARNING")

        await progress(
            "locate",
            "done" if incident.has_coordinates() else "degraded",
            incident.location if incident.has_coordinates() else "Location could not be resolved",
        )

        # Step 2: Load disaster plugin
        try:
            plugin = get_plugin(str(incident.disaster_type))
            self.log("plugin_loaded", {"plugin": plugin.__class__.__name__})
            pkg.plugin_aftereffects = plugin.get_aftereffects()
            pkg.plugin_validation_warnings = plugin.validate(incident)
            for w in pkg.plugin_validation_warnings:
                incident.add_timeline_event("plugin_validation_warning", w)
        except Exception as e:
            plugin = None
            self.log("plugin_load_failed", {"error": str(e)}, level="WARNING")

        # Step 3: PARALLEL — Summarize + Classify
        await progress("understand", "running", "")
        t0 = time.time()
        try:
            summary_task = asyncio.create_task(self.summarizer.summarize_async(incident))
            classify_task = asyncio.create_task(
                self.classifier.classify_async(incident, plugin=plugin)
            )
            summary, classification = await asyncio.gather(
                summary_task, classify_task, return_exceptions=True
            )
            step_duration = round(time.time() - t0, 3)
            # Both agents catch their own errors and return None, which used to
            # be logged as a success in the execution trace.
            if summary is None:
                summary = RuntimeError("no usable output")
            if classification is None:
                classification = RuntimeError("no usable output")
            if isinstance(summary, Exception):
                self.log("summarizer_failed", {"error": str(summary)}, level="ERROR")
                pkg.agent_executions.append(self._exec_record(
                    "summarizer", self.summarizer.model, step_duration, False, str(summary)
                ))
                summary = None
            else:
                pkg.agent_executions.append(self._exec_record(
                    "summarizer", self.summarizer.model, step_duration, True
                ))
            if isinstance(classification, Exception):
                self.log("classifier_failed", {"error": str(classification)}, level="ERROR")
                pkg.agent_executions.append(self._exec_record(
                    "classifier", self.classifier.model, step_duration, False, str(classification)
                ))
                classification = None
            else:
                pkg.agent_executions.append(self._exec_record(
                    "classifier", self.classifier.model, step_duration, True
                ))
        except Exception as e:
            self.log("parallel_step_failed", {"error": str(e)}, level="ERROR")
            summary, classification = None, None

        pkg.summary = summary
        pkg.classification = classification

        await progress(
            "understand",
            "done" if summary and classification else "degraded",
            f"{str(getattr(classification.primary_type, 'value', classification.primary_type)).capitalize()}, {classification.confidence:.0%} confident"
            if classification
            else "AI unavailable, using source data only",
        )

        # Step 3a: a report whose hazard the keywords could not identify takes
        # the classifier's answer, so the zone and plan below fit the hazard.
        if (
            incident.disaster_type == "unknown"
            and classification
            and not classification.needs_human_review
            and classification.primary_type != "unknown"
        ):
            # The plain value: str() of the enum reads "DisasterType.FLOOD" and finds no plugin.
            incident.disaster_type = DisasterType(classification.primary_type).value
            incident.add_timeline_event("type_identified", f"Classifier: {incident.disaster_type}")
            plugin = get_plugin(str(incident.disaster_type))
            pkg.plugin_aftereffects = plugin.get_aftereffects()

        # Step 3b: Reconcile severity — an AI assessment may never silently
        # downgrade a severity derived from an authoritative source.
        try:
            pkg.severity_assessment = reconcile_severity(incident, summary)
            incident.add_timeline_event(
                "severity_reconciled",
                f"{getattr(pkg.severity_assessment.final_severity, 'value', pkg.severity_assessment.final_severity)} ({pkg.severity_assessment.severity_source})",
            )
        except Exception as e:
            self.log("severity_reconcile_failed", {"error": str(e)}, level="WARNING")

        # Step 4: Create impact Zone (single source of truth for radius —
        # used for both resource search and the map/geojson below).
        # Real wind data is threaded through here — previously this called
        # zone_from_incident(incident) with no wind args at all, so the
        # fire wind-adjusted ellipse logic that already existed in
        # tools/zone_mapper.py could never actually trigger in the live
        # pipeline; every fire incident silently got a plain circle.
        await progress("map", "running", "")
        zone_geojson, zone_radius = {}, 10.0
        try:
            wind_speed = weather.wind_speed_kmh if weather else 0.0
            wind_dir = weather.wind_direction_deg if weather else 0.0
            zone_geojson, zone_radius = zone_from_incident(
                incident, wind_direction_deg=wind_dir, wind_speed_kmh=wind_speed
            )
            pkg.impact_zone_geojson = zone_geojson
            pkg.affected_radius_km = zone_radius

            geo_params = plugin.get_geo_parameters() if plugin else {}
            # Must match the condition in zone_from_incident: only fire zones
            # are wind-adjusted, though the flood plugin also says "ellipse".
            is_ellipse = (
                geo_params.get("shape") == "ellipse"
                and incident.disaster_type == "fire"
                and wind_speed > 10
            )
            is_official = incident.official_area_geojson is not None
            pkg.impact_zone_is_estimate = not is_official
            geo_confidence = LOCATION_SOURCE_CONFIDENCE.get(
                incident.location_source, ConfidenceLevel.UNKNOWN
            )
            pkg.geospatial_provenance = GeospatialProvenance(
                method=(
                    "official_alert_polygon"
                    if is_official
                    else "wind_adjusted_ellipse" if is_ellipse else "aeqd_circular_buffer"
                ),
                radius_km=zone_radius,
                shape="polygon" if is_official else "ellipse" if is_ellipse else "circle",
                is_official_boundary=is_official,
                location_source=incident.location_source,
                confidence=geo_confidence,
            )
        except Exception as e:
            self.log("zone_creation_failed", {"error": str(e)}, level="ERROR")

        # Step 4b: Population estimate — always an approximation, never
        # census-quality; ships with method/confidence/error-margin attached.
        # Counted before planning so the plan is sized to this number and not
        # to a population the model guesses.
        try:
            if zone_geojson:
                counted = await asyncio.to_thread(population_in_zone, zone_geojson)
                if counted:
                    pkg.population_estimate = PopulationEstimate(
                        estimated_population=round(counted["population"], -2),
                        places_counted=counted["places"],
                        largest_places=counted["largest"],
                    )
        except Exception as e:
            self.log("population_estimate_failed", {"error": str(e)}, level="WARNING")

        # Step 5: Allocate resources (single LLM call — previously this ran
        # twice per incident, once without weather then again with it)
        await progress("map", "done", f"{zone_radius:g} km radius")
        await progress("plan", "running", "")
        used_baseline = True
        t0 = time.time()
        try:
            alloc_result = await asyncio.to_thread(
                self.allocator.allocate,
                incident,
                summary,
                classification,
                weather_context=weather_context,
                plugin=plugin,
                population=(
                    pkg.population_estimate.estimated_population
                    if pkg.population_estimate else None
                ),
            )
            pkg.resources = alloc_result.get("resources", [])
            pkg.rag_citations = alloc_result.get("rag_citations", [])
            pkg.rag_confidence = alloc_result.get("rag_confidence", pkg.rag_confidence)
            # affected_radius_km stays the drawn zone's radius. The model's own
            # guess used to override it, so the number shown did not match the
            # area on the map.
            used_baseline = bool(alloc_result.get("used_fallback", False))
            pkg.agent_executions.append(self._exec_record(
                "allocator", self.allocator.model, round(time.time() - t0, 3), not used_baseline,
                "LLM unavailable — used the planning baseline" if used_baseline else None,
            ))
        except Exception as e:
            self.log("allocator_failed", {"error": str(e)}, level="ERROR")
            pkg.agent_executions.append(self._exec_record(
                "allocator", self.allocator.model, round(time.time() - t0, 3), False, str(e)
            ))

        await progress(
            "plan",
            "degraded" if used_baseline else "done",
            "Planning baseline used" if used_baseline else f"{len(pkg.resources)} resource types",
        )

        # Step 6: Nearest resources — status is always UNKNOWN, never assumed
        # operational, since OSM data is not a live availability feed.
        nearby_resources = []
        try:
            if incident.has_coordinates():
                nearby_resources = await asyncio.to_thread(
                    find_nearest_resources,
                    incident.lat,
                    incident.lon,
                    radius_km=pkg.affected_radius_km + 20,
                    resource_type="all",
                    max_results=5,
                )
                for r in nearby_resources:
                    r.setdefault("operational_status", "UNKNOWN")
                pkg.nearby_resources = nearby_resources
            self.log(
                "resources_found", {"incident_id": incident.id, "resources": len(nearby_resources)}
            )
        except Exception as e:
            self.log("geo_step_failed", {"error": str(e)}, level="WARNING")

        # Step 6a: Vulnerability layer — reports ONLY what's actually
        # knowable from data already in this pipeline (nearby medical
        # infrastructure). No census/demographic dataset is integrated, so
        # this deliberately does not fabricate age-distribution or
        # vulnerability scores; it says so explicitly instead.
        try:
            pkg.vulnerability = VulnerabilityAssessment(
                nearby_hospitals=sum(
                    1 for r in nearby_resources if r.get("resource_type") == "hospital"
                ),
                nearby_ndrf_bases=sum(
                    1 for r in nearby_resources if r.get("resource_type") == "ndrf_base"
                ),
                demographic_data_available=False,
            )
        except Exception as e:
            self.log("vulnerability_assessment_failed", {"error": str(e)}, level="WARNING")

        # Step 6c: Claim validation — numeric claims (casualty/impact
        # figures) in the AI summary must be traceable to the source text
        # or the system's own labeled population estimate, never invented.
        try:
            pkg.claim_validation = validate_summary_claims(summary, incident, pkg.population_estimate)
            if not pkg.claim_validation.supported:
                incident.add_timeline_event(
                    "unsupported_claims_detected",
                    f"Numbers not found in source text: {pkg.claim_validation.unsupported_numbers}",
                )
        except Exception as e:
            self.log("claim_validation_failed", {"error": str(e)}, level="WARNING")

        # Step 7: Generate Map
        try:
            pkg.map_html = await asyncio.to_thread(
                generate_incident_map, incident, zone_geojson, nearby_resources, pkg.affected_radius_km
            )
            self.log(
                "map_generated", {"incident_id": incident.id, "map_size_chars": len(pkg.map_html)}
            )
        except Exception as e:
            self.log("map_generation_failed", {"error": str(e)}, level="ERROR")

        # Step 8: Generate alerts (always DRAFT — this pipeline never
        # auto-broadcasts; see AlertPackage.ai_disclaimer and Step 9c below)
        await progress("draft", "running", "")
        effective_severity = (
            pkg.severity_assessment.final_severity if pkg.severity_assessment else None
        )
        t0 = time.time()
        try:
            alerts = await asyncio.to_thread(
                self.alert_gen.generate, incident, summary, classification, pkg.resources,
                effective_severity=effective_severity,
            )
            pkg.alert_sms = alerts.get("alert_sms", "")
            pkg.alert_social = alerts.get("alert_social", "")
            pkg.alert_official = alerts.get("alert_official", "")
            # generate() handles its own LLM failure internally and returns
            # canned fallback text rather than raising, so "didn't raise"
            # is NOT the same as "succeeded" here — record what actually
            # happened, otherwise a total alert-generation failure shows
            # up as a green tick in the execution trace.
            used_fallback = alerts.get("used_fallback", False)
            pkg.agent_executions.append(self._exec_record(
                "alert-generator", self.alert_gen.model, round(time.time() - t0, 3),
                not used_fallback,
                "LLM unavailable — used the standard template" if used_fallback else None,
            ))
        except Exception as e:
            self.log("alert_gen_failed", {"error": str(e)}, level="ERROR")
            fallback = self.alert_gen._fallback_alerts(incident, effective_severity=effective_severity)
            pkg.alert_sms = fallback["alert_sms"]
            pkg.alert_social = fallback["alert_social"]
            pkg.alert_official = fallback["alert_official"]
            pkg.agent_executions.append(self._exec_record(
                "alert-generator", self.alert_gen.model, round(time.time() - t0, 3), False, str(e)
            ))

        await progress("draft", "done" if pkg.agent_executions[-1].success else "degraded", "")
        await progress("check", "running", "")

        # Step 9: Human review gate — deterministic, evaluated last so it can
        # see classification, severity reconciliation, and population impact.
        try:
            review = evaluate_review_requirement(
                incident, classification, pkg.severity_assessment,
                pkg.population_estimate, pkg.claim_validation,
                pkg.plugin_validation_warnings,
            )
            pkg.requires_human_review = bool(review.reasons)
            pkg.review_reasons = review.reasons
            if review.reasons:
                incident.add_timeline_event(
                    "flagged_for_human_review", ", ".join(review.reasons)
                )
        except Exception as e:
            self.log("human_review_eval_failed", {"error": str(e)}, level="WARNING")
            pkg.requires_human_review = True
            pkg.review_reasons = ["REVIEW_EVALUATION_FAILED"]

        # Step 9b: Confidence breakdown — separate dimensions, never one
        # collapsed universal score.
        try:
            pkg.confidence.source_confidence = score_to_confidence_level(
                incident.source_reliability
            )
            pkg.confidence.classification_confidence = (
                score_to_confidence_level(classification.confidence) if classification else None
            ) or pkg.confidence.classification_confidence
            # Reflects HOW coordinates were resolved (source-provided
            # epicenter vs. a coarse fallback-table city-center guess),
            # not a flat assumption that any coordinates = decent confidence.
            pkg.confidence.geospatial_confidence = LOCATION_SOURCE_CONFIDENCE.get(
                incident.location_source, ConfidenceLevel.UNKNOWN
            )
            if pkg.population_estimate:
                pkg.confidence.population_confidence = pkg.population_estimate.confidence
            # Reflects actual RAG evidence quality (tools/rag_utils.py),
            # not a flat assumption — no supporting precedent found means
            # LOW confidence even if the LLM still produced a plan.
            pkg.confidence.resource_confidence = pkg.rag_confidence
        except Exception as e:
            self.log("confidence_breakdown_failed", {"error": str(e)}, level="WARNING")

        # Step 9c: Alert safety gate — formalizes "never auto-broadcast".
        # broadcast_ready can only be True once a human has explicitly set
        # incident.human_verified; nothing in this pipeline sets that itself.
        try:
            pkg.broadcast_ready, pkg.broadcast_blockers = evaluate_broadcast_readiness(pkg, incident)
        except Exception as e:
            self.log("broadcast_gate_failed", {"error": str(e)}, level="WARNING")
            pkg.broadcast_ready = False
            pkg.broadcast_blockers = ["GATE_EVALUATION_FAILED"]

        # Step 10: Store enriched incident in ChromaDB
        try:
            incident.processed = True
            await asyncio.to_thread(self.store.add_incident, incident)
        except Exception as e:
            self.log("store_failed", {"error": str(e)}, level="WARNING")

        pkg.pipeline_duration_seconds = round(time.time() - start_time, 2)
        await progress(
            "check",
            "done",
            f"{len(pkg.review_reasons)} points for review" if pkg.review_reasons else "No flags raised",
        )
        self.log(
            "pipeline_complete",
            {
                "incident_id": incident.id,
                "duration_s": pkg.pipeline_duration_seconds,
                "sms_len": len(pkg.alert_sms),
                "requires_human_review": pkg.requires_human_review,
            },
        )
        return pkg

    async def process_batch(self, incidents: list[IncidentReport]) -> list[AlertPackage]:
        """Process multiple incidents — runs sequentially to avoid rate limits."""
        results = []
        for incident in incidents:
            try:
                pkg = await self.process_incident(incident)
                if pkg:
                    results.append(pkg)
            except Exception as e:
                self.log(
                    "batch_incident_failed",
                    {"incident_id": incident.id, "error": str(e)},
                    level="ERROR",
                )
                continue
        return results

    async def stream(self) -> AsyncIterator[AlertPackage]:
        """Stream processed incidents for the WebSocket live feed (Phase 5)."""
        from tools.source_aggregator import SourceAggregator

        agg = SourceAggregator()
        incidents = agg.poll()
        for incident in incidents:
            pkg = await self.process_incident(incident)
            if pkg:
                yield pkg

    def _build_prompt(self, input_data: dict) -> str:
        return ""
