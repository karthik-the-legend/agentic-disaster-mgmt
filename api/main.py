import asyncio
import logging
from datetime import datetime, timezone
from typing import Optional
import sys
import os

# Fix for Streamlit Cloud / any deployment environment
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from agents.coordinator import CoordinatorAgent
from config.schemas import IncidentReport
from tools.incident_store import IncidentStore
from tools.normalizer import normalize
from tools.map_generator import generate_incident_map
from tools.zone_mapper import zone_from_incident
from tools.resource_finder import find_nearest_resources

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger(__name__)

# ─── App Setup ────────────────────────────────────────────────────────────────
app = FastAPI(
    title="Agentic Disaster Management System",
    description="Multi-agent AI for real-time disaster response",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Singleton Instances ──────────────────────────────────────────────────────
coordinator = CoordinatorAgent()
store = IncidentStore()

# In-memory cache: incident_id → AlertPackage dict
# NOTE: In production, replace with Redis
_package_cache: dict[str, dict] = {}


# ─── WebSocket Connection Manager ────────────────────────────────────────────
class ConnectionManager:
    def __init__(self):
        self.active: list[WebSocket] = []

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.active.append(ws)
        logger.info(f"WS connected. Active connections: {len(self.active)}")

    def disconnect(self, ws: WebSocket):
        self.active = [w for w in self.active if w != ws]
        logger.info(f"WS disconnected. Active connections: {len(self.active)}")

    async def broadcast(self, data: dict):
        dead = []
        for ws in self.active:
            try:
                await ws.send_json(data)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


manager = ConnectionManager()


# ─── Pydantic Models ──────────────────────────────────────────────────────────
class ProcessRequest(BaseModel):
    text: str
    location: str = ""
    title: str = ""


class IncidentSummary(BaseModel):
    id: str
    title: str
    disaster_type: str
    severity: str
    location: str
    lat: Optional[float] = None
    lon: Optional[float] = None
    timestamp: str
    source: str
    has_map: bool = False


class ReviewDecisionRequest(BaseModel):
    reviewer: str
    decision: str  # "approve" | "reject"
    notes: str = ""


# ─── Helper ───────────────────────────────────────────────────────────────────
def _to_summary(incident: IncidentReport, pkg: dict) -> dict:
    return {
        "id": incident.id,
        "title": incident.title,
        "disaster_type": str(incident.disaster_type),
        "severity": str(incident.severity),
        "location": incident.location,
        "lat": incident.lat,
        "lon": incident.lon,
        "timestamp": incident.timestamp.isoformat(),
        "source": incident.source,
        "has_map": bool(pkg.get("map_html")),
        "alert_sms": pkg.get("alert_sms", ""),
        "resources": len(pkg.get("resources", [])),
        "pipeline_duration_s": pkg.get("pipeline_duration_seconds"),
        "requires_human_review": pkg.get("requires_human_review", False),
        "review_reasons": pkg.get("review_reasons", []),
        "human_verified": incident.human_verified,
        "broadcast_ready": pkg.get("broadcast_ready", False),
    }


# ─── Endpoints ────────────────────────────────────────────────────────────────


@app.get("/")
async def root():
    return {
        "name": "ADMS API",
        "version": "1.0.0",
        "incidents_cached": len(_package_cache),
        "docs": "/docs",
    }


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "agents_ready": True,
        "incidents_stored": store.count(),
        "incidents_cached": len(_package_cache),
        "ws_connections": len(manager.active),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/incidents")
async def get_incidents(
    limit: int = 20,
    severity: Optional[str] = None,
    disaster_type: Optional[str] = None,
):
    """Return cached incidents, newest first, with optional filters."""
    pkgs = list(_package_cache.values())

    if severity:
        pkgs = [p for p in pkgs if p.get("incident", {}).get("severity") == severity]
    if disaster_type:
        pkgs = [p for p in pkgs if p.get("incident", {}).get("disaster_type") == disaster_type]

    pkgs.sort(
        key=lambda p: p.get("incident", {}).get("timestamp", ""),
        reverse=True,
    )

    return {
        "total": len(pkgs),
        "incidents": [_to_summary(IncidentReport(**p["incident"]), p) for p in pkgs[:limit]],
    }


@app.get("/incidents/review-queue")
async def get_review_queue():
    """
    All cached incidents currently flagged requires_human_review — the
    human-in-the-loop review queue (spec: dashboard must show one, not
    just a per-incident flag). Must be declared before the
    /incidents/{incident_id} route below or FastAPI would try to match
    "review-queue" as an incident_id.
    """
    pending = [
        p for p in _package_cache.values() if p.get("requires_human_review", False)
    ]
    pending.sort(key=lambda p: p.get("incident", {}).get("timestamp", ""), reverse=True)
    return {
        "total_pending": len(pending),
        "incidents": [_to_summary(IncidentReport(**p["incident"]), p) for p in pending],
    }


@app.get("/incidents/{incident_id}")
async def get_incident_detail(incident_id: str):
    """Return full AlertPackage for a specific incident (map_html excluded)."""
    pkg = _package_cache.get(incident_id)
    if not pkg:
        raise HTTPException(
            status_code=404,
            detail=f"Incident {incident_id} not found",
        )
    return {k: v for k, v in pkg.items() if k != "map_html"}


@app.get("/incidents/{incident_id}/map")
async def get_incident_map(incident_id: str):
    """Return Folium map HTML string for embedding in Streamlit."""
    pkg = _package_cache.get(incident_id)
    if not pkg:
        raise HTTPException(
            status_code=404,
            detail=f"Incident {incident_id} not found",
        )

    map_html = pkg.get("map_html")
    if not map_html:
        try:
            incident = IncidentReport(**pkg["incident"])
            zone, radius = zone_from_incident(incident)
            resources = find_nearest_resources(incident.lat, incident.lon, radius + 20)
            map_html = generate_incident_map(incident, zone, resources, radius)
            pkg["map_html"] = map_html
        except Exception as e:
            raise HTTPException(
                status_code=500,
                detail=f"Map generation failed: {e}",
            )

    return {"incident_id": incident_id, "map_html": map_html}


@app.post("/incidents/{incident_id}/review")
async def submit_review_decision(incident_id: str, req: ReviewDecisionRequest):
    """
    Record a human review decision. This is the ONLY way
    incident.human_verified can become True in this system — nothing in
    the automated pipeline sets it. Approving re-evaluates
    broadcast_ready (tools/alert_safety_gate.py) so its effect is visible
    immediately, not just recorded.

    This does not send anything anywhere — there is no broadcast
    integration in this codebase. It only unlocks the broadcast_ready
    flag being True, which downstream systems could someday act on.
    """
    from tools.alert_safety_gate import evaluate_broadcast_readiness
    from config.schemas import AlertPackage, HumanReviewRecord

    if req.decision not in ("approve", "reject"):
        raise HTTPException(status_code=400, detail="decision must be 'approve' or 'reject'")

    pkg = _package_cache.get(incident_id)
    if not pkg:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id} not found")

    incident = IncidentReport(**pkg["incident"])
    incident.human_verified = req.decision == "approve"
    incident.add_timeline_event(
        "human_review_decision",
        f"{req.decision.upper()} by {req.reviewer}" + (f": {req.notes}" if req.notes else ""),
    )
    pkg["incident"] = incident.dict()
    # A human has now looked at it either way — the PENDING state is
    # resolved. Rejection still can't become broadcast_ready because
    # human_verified stays False in that case.
    pkg["requires_human_review"] = False

    record = HumanReviewRecord(
        incident_id=incident_id,
        reasons=pkg.get("review_reasons", []),
        status="APPROVED" if req.decision == "approve" else "REJECTED",
        reviewer=req.reviewer,
        reviewed_at=datetime.now(timezone.utc),
        decision=req.decision,
    )

    alert_pkg = AlertPackage(**{**pkg, "incident": incident})
    broadcast_ready, blockers = evaluate_broadcast_readiness(alert_pkg, incident)
    pkg["broadcast_ready"] = broadcast_ready
    pkg["broadcast_blockers"] = blockers
    _package_cache[incident_id] = pkg

    await manager.broadcast(
        {
            "type": "review_decision",
            "data": {"incident_id": incident_id, "decision": req.decision, "broadcast_ready": broadcast_ready},
        }
    )

    return {
        "incident_id": incident_id,
        "review": record.dict(),
        "broadcast_ready": broadcast_ready,
        "broadcast_blockers": blockers,
    }


@app.post("/process")
async def process_incident(req: ProcessRequest):
    """
    Run a raw text alert through the full agent pipeline.
    Returns the complete AlertPackage (map_html excluded).
    """
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="Text cannot be empty")

    raw = {
        "text": req.text,
        "location": req.location,
        "title": req.title or req.text[:80],
    }

    incident = normalize(raw, "manual")
    if not incident:
        raise HTTPException(
            status_code=422,
            detail="Could not parse incident from provided text",
        )

    try:
        pkg = await coordinator.process_incident(incident)
    except Exception as e:
        logger.error(f"/process pipeline error: {e}")
        raise HTTPException(status_code=500, detail=f"Pipeline error: {e}")

    if not pkg:
        raise HTTPException(
            status_code=500,
            detail="Pipeline returned no result",
        )

    pkg_dict = pkg.dict()
    _package_cache[pkg.incident_id] = pkg_dict

    # Broadcast to all active WebSocket clients
    await manager.broadcast(
        {
            "type": "new_incident",
            "data": _to_summary(incident, pkg_dict),
        }
    )

    return {k: v for k, v in pkg_dict.items() if k != "map_html"}


@app.post("/ingest/poll")
async def ingest_poll(
    sources: Optional[str] = None,
    max_incidents: int = 5,
):
    """
    Poll live sources (USGS/NWS, optionally NewsAPI), deduplicate +
    correlate reports of the same underlying event (tools/deduplication.py),
    then run up to `max_incidents` (highest-severity first) through the
    full agent pipeline. Capped by default to control LLM cost — this is a
    manually-triggered ingestion pass, not an unattended live feed.

    Args:
        sources: comma-separated subset of "usgs,nws,news" (default: usgs,nws)
        max_incidents: cap on how many deduplicated incidents to actually
                        process through the (expensive) agent pipeline
    """
    from tools.source_aggregator import SourceAggregator

    source_list = [s.strip() for s in sources.split(",")] if sources else None

    try:
        agg = SourceAggregator()
        deduped = agg.poll(sources=source_list)
    except Exception as e:
        logger.error(f"/ingest/poll aggregation error: {e}")
        raise HTTPException(status_code=502, detail=f"Source polling failed: {e}")

    to_process = deduped[: max(0, max_incidents)]

    packages = await coordinator.process_batch(to_process)

    processed_summaries = []
    for pkg in packages:
        pkg_dict = pkg.dict()
        _package_cache[pkg.incident_id] = pkg_dict
        summary = _to_summary(pkg.incident, pkg_dict)
        processed_summaries.append(summary)
        await manager.broadcast({"type": "new_incident", "data": summary})

    return {
        "sources_polled": source_list or ["usgs", "nws"],
        "raw_deduplicated_count": len(deduped),
        "processed_count": len(processed_summaries),
        "skipped_count": max(0, len(deduped) - len(to_process)),
        "incidents": processed_summaries,
    }


@app.websocket("/ws/live")
async def websocket_live(ws: WebSocket):
    """
    WebSocket endpoint — streams new incidents in real time.
    Sends heartbeat every 25 s to keep the connection alive.
    """
    await manager.connect(ws)
    try:
        while True:
            await asyncio.sleep(25)
            await ws.send_json(
                {
                    "type": "heartbeat",
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "cached_incidents": len(_package_cache),
                }
            )
    except WebSocketDisconnect:
        manager.disconnect(ws)
