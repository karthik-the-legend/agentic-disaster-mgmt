import asyncio
import logging
import time
from typing import AsyncIterator

from tools.weather_fetcher import WeatherFetcher
from tools.zone_mapper import zone_from_incident
from tools.resource_finder import find_nearest_resources
from tools.map_generator import generate_incident_map

from config.schemas import IncidentReport, AlertPackage
from agents.base import BaseAgent
from agents.summarizer import SummarizerAgent
from agents.classifier import ClassifierAgent
from agents.allocator import AllocatorAgent
from agents.alert_generator import AlertGeneratorAgent
from tools.incident_store import IncidentStore
from tools.geocoder import enrich_incident_coordinates
from config.plugin_registry import get_plugin

logger = logging.getLogger(__name__)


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

    def run(self, input_data: dict) -> dict:
        """Sync wrapper — runs the async pipeline in a new event loop."""
        incident = input_data.get("incident")
        if not incident:
            return {"error": "No incident provided"}
        pkg = asyncio.run(self.process_incident(incident))
        return pkg.dict() if pkg else {}

    async def process_incident(self, incident: IncidentReport) -> AlertPackage | None:
        """
        Async pipeline — runs Summarizer and Classifier in parallel.
        Returns complete AlertPackage or None on total failure.
        """
        start_time = time.time()
        self.log(
            "pipeline_start", {"incident_id": incident.id, "type": str(incident.disaster_type)}
        )

        pkg = AlertPackage(incident_id=incident.id, incident=incident)

        # Step 1: Enrich coordinates
        try:
            enrich_incident_coordinates(incident)
        except Exception as e:
            self.log("geocode_failed", {"error": str(e)}, level="WARNING")

        # Step 1b: Fetch weather context
        weather_context = "Not available"
        try:
            wf = WeatherFetcher()
            weather = wf.fetch_for_incident(incident)
            if weather:
                weather_context = weather.to_prompt_string()
        except Exception as e:
            self.log("weather_fetch_failed", {"error": str(e)}, level="WARNING")

        # Step 2: Load disaster plugin
        try:
            plugin = get_plugin(str(incident.disaster_type))
            self.log("plugin_loaded", {"plugin": plugin.__class__.__name__})
        except Exception as e:
            plugin = None
            self.log("plugin_load_failed", {"error": str(e)}, level="WARNING")

        # Step 3: PARALLEL — Summarize + Classify
        try:
            summary_task = asyncio.create_task(self.summarizer.summarize_async(incident))
            classify_task = asyncio.create_task(self.classifier.classify_async(incident))
            summary, classification = await asyncio.gather(
                summary_task, classify_task, return_exceptions=True
            )
            if isinstance(summary, Exception):
                self.log("summarizer_failed", {"error": str(summary)}, level="ERROR")
                summary = None
            if isinstance(classification, Exception):
                self.log("classifier_failed", {"error": str(classification)}, level="ERROR")
                classification = None
        except Exception as e:
            self.log("parallel_step_failed", {"error": str(e)}, level="ERROR")
            summary, classification = None, None

        pkg.summary = summary
        pkg.classification = classification

        # Step 4: Allocate resources
        try:
            alloc_result = self.allocator.allocate(
                incident, summary, classification, weather_context=weather_context
            )
            pkg.resources = alloc_result.get("resources", [])
            pkg.affected_radius_km = alloc_result.get("affected_radius_km", 10.0)
        except Exception as e:
            self.log("allocator_failed", {"error": str(e)}, level="ERROR")

        # Step 4b: Weather + Nearest Resources
        weather_ctx = "Weather data not available"
        nearby_resources = []
        try:
            weather = self.weather_fetcher.fetch_for_incident(incident)
            if weather:
                weather_ctx = weather.to_prompt_string()
                alloc_with_weather = self.allocator.allocate(
                    incident, summary, classification, weather_context=weather_ctx
                )
                pkg.resources = alloc_with_weather.get("resources", pkg.resources)
                pkg.affected_radius_km = alloc_with_weather.get(
                    "affected_radius_km", pkg.affected_radius_km
                )

            if incident.lat and incident.lon:
                nearby_resources = find_nearest_resources(
                    incident.lat,
                    incident.lon,
                    radius_km=pkg.affected_radius_km + 20,
                    resource_type="all",
                    max_results=5,
                )
            self.log(
                "resources_found", {"incident_id": incident.id, "resources": len(nearby_resources)}
            )
        except Exception as e:
            self.log("geo_step_failed", {"error": str(e)}, level="WARNING")

        # Step 4c: Create Zone + Generate Map
        try:
            zone_geojson, zone_radius = zone_from_incident(incident)
            pkg.impact_zone_geojson = zone_geojson
            pkg.affected_radius_km = zone_radius
            pkg.map_html = generate_incident_map(
                incident, zone_geojson, nearby_resources, zone_radius
            )
            self.log(
                "map_generated", {"incident_id": incident.id, "map_size_chars": len(pkg.map_html)}
            )
        except Exception as e:
            self.log("map_generation_failed", {"error": str(e)}, level="ERROR")

        # Step 5: Generate alerts
        try:
            alerts = self.alert_gen.generate(incident, summary, classification, pkg.resources)
            pkg.alert_sms = alerts.get("alert_sms", "")
            pkg.alert_social = alerts.get("alert_social", "")
            pkg.alert_official = alerts.get("alert_official", "")
        except Exception as e:
            self.log("alert_gen_failed", {"error": str(e)}, level="ERROR")
            fallback = self.alert_gen._fallback_alerts(incident)
            pkg.alert_sms = fallback["alert_sms"]

        # Step 6: Store enriched incident in ChromaDB
        try:
            incident.processed = True
            self.store.add_incident(incident)
        except Exception as e:
            self.log("store_failed", {"error": str(e)}, level="WARNING")

        pkg.pipeline_duration_seconds = round(time.time() - start_time, 2)
        self.log(
            "pipeline_complete",
            {
                "incident_id": incident.id,
                "duration_s": pkg.pipeline_duration_seconds,
                "sms_len": len(pkg.alert_sms),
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
