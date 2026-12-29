import asyncio
import logging
import math
import textwrap
import mimetypes
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional
import sys
import os

# Fix for Streamlit Cloud / any deployment environment
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# Must run before anything makes an HTTPS call. IncidentStore() below is
# constructed at import time and fetches the embedding model over TLS, so
# on a machine behind a TLS-intercepting proxy/antivirus the API would
# otherwise fail to boot entirely. See tools/ssl_compat.py.
from tools.ssl_compat import enable_system_cert_store

enable_system_cert_store()

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from agents.coordinator import CoordinatorAgent
from agents.translator import LANGUAGES, TranslatorAgent
from config.constants import (
    ADMS_API_KEY,
    CORS_ALLOWED_ORIGINS,
    FEED_ENABLED,
    FEED_INTERVAL_SECONDS,
    GROQ_API_KEY,
    RATE_LIMIT_PER_MINUTE,
)
from config.schemas import AlertPackage, HumanReviewRecord, IncidentReport
from tools.alert_safety_gate import evaluate_broadcast_readiness
from tools.cap_export import build_cap
from tools.database import Database, PackageCache
from tools.geocoder import geocode_with_source
from tools.live_feed import LiveFeed, sort_key
from tools.official_message import OfficialMessages
from tools.places import country_at, nearest_place, population_in_zone, state_at
from tools.weather_fetcher import WeatherFetcher
from tools.incident_store import IncidentStore
from tools.normalizer import normalize
from tools.map_generator import generate_incident_map
from tools.rate_limiter import RateLimiter
from tools.geo_utils import haversine_distance_km
from tools.zone_mapper import zone_from_incident
from tools.resource_finder import find_nearest_resources, has_hospital_list

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger(__name__)

WEB_DIR = Path(__file__).resolve().parent.parent / "web"

# Python reads these from the Windows registry, where they are often missing
# or text/plain. Browsers refuse to run a module script served as plain text.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/manifest+json", ".webmanifest")


# ─── App Setup ────────────────────────────────────────────────────────────────
def _warm_up():
    """Reads the large files before the first click, one by one so that pages stay quick."""
    nearest_place(20.6, 79.0)
    find_nearest_resources(20.6, 79.0, 1.0)
    store.warm_up()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    tasks = []
    if FEED_ENABLED:
        tasks.append(asyncio.create_task(feed.run_forever(FEED_INTERVAL_SECONDS, _after_poll, _announce_start)))
    tasks.append(asyncio.create_task(asyncio.to_thread(_warm_up)))
    yield
    for t in tasks:
        t.cancel()
    logger.info(f"Shutting down — closing {len(manager.active)} active WS connections")
    await manager.close_all()


app = FastAPI(
    lifespan=lifespan,
    title="Agentic Disaster Management System",
    description="Multi-agent AI for real-time disaster response",
    version="3.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOWED_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Singleton Instances ──────────────────────────────────────────────────────
coordinator = CoordinatorAgent()
store = IncidentStore()

db = Database()
feed = LiveFeed(db)
messages = OfficialMessages(db)
weather_fetcher = WeatherFetcher()
translator = TranslatorAgent()

# incident_id → AlertPackage dict, written through to SQLite
_package_cache: dict[str, dict] = PackageCache(db)

# incident_id → progress of the current or most recent analysis
_runs: dict[str, dict] = {}
# Reports typed by a person, kept here until their analysis is stored
_pending: dict[str, IncidentReport] = {}
# Each analysis makes four LLM calls; more than two at once trips the
# provider's free-tier rate limit and degrades all of them.
_run_slots = asyncio.Semaphore(2)
_run_tasks: set[asyncio.Task] = set()

# ─── Security (V2 Phase 8, all optional — see .env.example) ──────────────────
_rate_limiter = RateLimiter(RATE_LIMIT_PER_MINUTE)


async def require_api_key(x_api_key: Optional[str] = Header(default=None)):
    """
    No-op unless ADMS_API_KEY is configured — keeps a local/demo
    deployment working exactly as before. Set ADMS_API_KEY to require a
    matching X-API-Key header on mutating endpoints.
    """
    if ADMS_API_KEY is None:
        return
    if x_api_key != ADMS_API_KEY:
        raise HTTPException(status_code=401, detail="Missing or invalid X-API-Key header")


async def enforce_rate_limit(request: Request):
    """
    Per-client-IP sliding-window limit on endpoints that trigger real LLM
    API calls (see tools/rate_limiter.py for why this matters beyond abuse
    prevention: cost/quota, not just load).
    """
    client_key = request.client.host if request.client else "unknown"
    if not _rate_limiter.allow(client_key):
        raise HTTPException(
            status_code=429,
            detail=f"Rate limit exceeded ({RATE_LIMIT_PER_MINUTE}/min). Try again shortly.",
        )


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

    async def close_all(self):
        """Graceful shutdown: close every active WS connection cleanly
        instead of letting the process exit out from under them."""
        for ws in list(self.active):
            try:
                await ws.close(code=1001)  # 1001 = "going away"
            except Exception:
                pass
        self.active = []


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
    reviewer: str = Field(min_length=1, max_length=80)
    decision: str  # "approve" | "reject"
    # `pipeline_start` of the draft on the reviewer's screen. A newer draft is refused.
    draft: Optional[datetime] = None
    notes: str = Field(default="", max_length=2000)
    # The reviewer's edits to the drafts, if any. Approval covers this text.
    alert_sms: Optional[str] = Field(default=None, max_length=1000)
    alert_social: Optional[str] = Field(default=None, max_length=2000)
    alert_official: Optional[str] = Field(default=None, max_length=20000)


class ReportRequest(BaseModel):
    text: str = Field(min_length=10, max_length=5000)
    location: str = Field(default="", max_length=200)
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lon: Optional[float] = Field(default=None, ge=-180, le=180)
    reporter: str = Field(default="", max_length=80)


class TranslateRequest(BaseModel):
    language: str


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
        "final_severity": (pkg.get("severity_assessment") or {}).get("final_severity") or incident.severity,
        "review_status": (pkg.get("review") or {}).get("status"),
        "broadcast_ready": pkg.get("broadcast_ready", False),
    }


# ─── Endpoints ────────────────────────────────────────────────────────────────


@app.get("/api")
async def api_info():
    return {
        "name": "ADMS API",
        "version": app.version,
        "incidents_cached": len(_package_cache),
        "docs": "/docs",
    }


@app.get("/health")
async def health():
    """
    Liveness/readiness probe. Deliberately makes no outbound network calls
    of its own (Groq/NewsAPI/OWM/USGS reachability) — a health check that
    depends on external services is itself a reliability risk, and would
    make this endpoint slow or flaky for reasons unrelated to whether this
    process is actually up. `groq_configured` reports config presence only.
    """
    return {
        "status": "ok",
        "agents_ready": True,
        "groq_configured": bool(GROQ_API_KEY),
        "incidents_stored": store.count(),
        "incidents_cached": len(_package_cache),
        "ws_connections": len(manager.active),
        "auth_enabled": ADMS_API_KEY is not None,
        "rate_limit_per_minute": RATE_LIMIT_PER_MINUTE,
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
        key=lambda p: str(p.get("incident", {}).get("timestamp", "")),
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
    pending.sort(key=lambda p: str(p.get("incident", {}).get("timestamp", "")), reverse=True)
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
            # Never echo the raw exception to the client: several fetchers
            # (news, weather) pass API keys as URL query params, and a
            # connection-error message can include the full request URL.
            # Full detail goes to the server log only.
            logger.error(f"/incidents/{incident_id}/map generation error: {e}")
            raise HTTPException(status_code=500, detail="Map generation failed")

    return {"incident_id": incident_id, "map_html": map_html}


@app.post("/incidents/{incident_id}/review", dependencies=[Depends(require_api_key)])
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
    if req.decision not in ("approve", "reject"):
        raise HTTPException(status_code=400, detail="decision must be 'approve' or 'reject'")

    pkg = _package_cache.get(incident_id)
    if not pkg:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id} not found")

    if _runs.get(incident_id, {}).get("state") == "running":
        raise HTTPException(status_code=409, detail="This incident is being analysed again. Wait for the new draft.")
    if pkg.get("review"):
        raise HTTPException(status_code=409, detail="This draft has already been decided on. Analyse again to start a new one.")
    if req.draft and AlertPackage(**pkg).pipeline_start != req.draft:
        raise HTTPException(status_code=409, detail="The draft has changed since you opened it. Read the new one before deciding.")

    # Work on a copy, so a failure part-way cannot leave a half-made decision.
    pkg = dict(pkg)
    incident = IncidentReport(**pkg["incident"])
    incident.human_verified = req.decision == "approve"
    incident.add_timeline_event(
        "human_review_decision",
        f"{req.decision.upper()} by {req.reviewer}" + (f": {req.notes}" if req.notes else ""),
    )
    pkg["incident"] = incident.model_dump()
    edited = []
    for field in ("alert_sms", "alert_social", "alert_official"):
        value = getattr(req, field)
        if value is not None and value != pkg.get(field):
            pkg[field] = value
            edited.append(field.removeprefix("alert_"))
    if edited:
        # Translations were made from the old wording.
        pkg["translations"] = {}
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
        notes=req.notes,
        edited=edited,
    )

    alert_pkg = AlertPackage(**{**pkg, "incident": incident})
    broadcast_ready, blockers = evaluate_broadcast_readiness(alert_pkg, incident)
    pkg["broadcast_ready"] = broadcast_ready
    pkg["broadcast_blockers"] = blockers
    pkg["review"] = record.model_dump()
    _package_cache[incident_id] = pkg
    db.record(
        req.reviewer,
        "approved" if req.decision == "approve" else "rejected",
        incident_id,
        "; ".join(filter(None, [incident.title, req.notes, f"edited {', '.join(edited)}" if edited else ""])),
    )

    await manager.broadcast(
        {
            "type": "review_decision",
            "data": {"incident_id": incident_id, "decision": req.decision, "broadcast_ready": broadcast_ready},
        }
    )

    return {
        "incident_id": incident_id,
        "review": record.model_dump(),
        "broadcast_ready": broadcast_ready,
        "broadcast_blockers": blockers,
    }


@app.post(
    "/process",
    dependencies=[Depends(require_api_key), Depends(enforce_rate_limit)],
)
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
        # See the map-generation handler above: never echo raw exception
        # text to the client — it can contain API keys embedded in URLs.
        logger.error(f"/process pipeline error: {e}")
        raise HTTPException(status_code=500, detail="Pipeline error — see server logs")

    if not pkg:
        raise HTTPException(
            status_code=500,
            detail="Pipeline returned no result",
        )

    pkg_dict = pkg.model_dump()
    _package_cache[pkg.incident_id] = pkg_dict

    # Broadcast to all active WebSocket clients
    await manager.broadcast(
        {
            "type": "new_incident",
            "data": _to_summary(incident, pkg_dict),
        }
    )

    return {k: v for k, v in pkg_dict.items() if k != "map_html"}


@app.post(
    "/ingest/poll",
    dependencies=[Depends(require_api_key), Depends(enforce_rate_limit)],
)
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
        raise HTTPException(status_code=502, detail="Source polling failed — see server logs")

    to_process = deduped[: max(0, max_incidents)]

    packages = await coordinator.process_batch(to_process)

    processed_summaries = []
    for pkg in packages:
        pkg_dict = pkg.model_dump()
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
            try:
                # Nothing is expected from clients; receiving is how a closed
                # connection is noticed straight away.
                await asyncio.wait_for(ws.receive_text(), timeout=25)
            except asyncio.TimeoutError:
                await ws.send_json(
                    {
                        "type": "heartbeat",
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                        "cached_incidents": len(_package_cache),
                    }
                )
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        manager.disconnect(ws)


# ─── Live feed + analysis runs (V3) ───────────────────────────────────────────
PIPELINE_STEPS = ["locate", "understand", "map", "plan", "draft", "check"]


async def _announce_feed(change: dict) -> None:
    if change["added"]:
        logger.info(f"Feed: {len(change['added'])} new, {len(change['removed'])} ended")
    await manager.broadcast({"type": "feed_updated", "data": change})


async def _announce_start() -> None:
    await manager.broadcast({"type": "refresh_started"})


async def _after_poll(change: dict) -> None:
    await _announce_feed(change)
    # Afterwards, so a slow answer never delays the alerts themselves.
    if await asyncio.to_thread(messages.fill, list(feed.incidents)):
        await manager.broadcast({"type": "outlines_updated"})


def _official_outline(incident: IncidentReport) -> dict | None:
    return incident.official_area_geojson or (messages.known(incident.id) or {}).get("outline")


def _geometry_kind(incident: IncidentReport) -> str:
    """How much the source said about where: an outline, a size, a point or nothing."""
    if _official_outline(incident):
        return "official"
    if not incident.has_coordinates():
        return "none"
    return "estimate" if incident.metrics.get("area_km2") else "point"


def _is_outdated(incident: IncidentReport, pkg: dict | None) -> bool:
    """True when the source has changed the alert since the agents read it."""
    if not pkg:
        return False
    was = pkg["incident"]
    was = was if isinstance(was, dict) else was.model_dump()
    now = incident.model_dump(include={"severity", "lat", "lon", "metrics", "expires"})
    # The agents may fill in a place the source did not give. That is not a change.
    keys = ["severity", "metrics"] + (["lat", "lon"] if incident.has_coordinates() else [])
    if any(was.get(k) != now[k] for k in keys):
        return True
    ends = was.get("expires")
    return (datetime.fromisoformat(ends) if isinstance(ends, str) else ends) != now["expires"]


def _feed_item(incident: IncidentReport) -> dict:
    message = messages.known(incident.id) or {}
    pkg = _package_cache.get(incident.id)
    outdated = _is_outdated(incident, pkg)
    # An older analysis must not hide the level the source gives now.
    final = None if outdated else ((pkg or {}).get("severity_assessment") or {}).get("final_severity")
    return {
        **incident.model_dump(
            mode="json",
            include={
                "id", "title", "source", "sources", "location", "lat", "lon", "disaster_type",
                "severity", "timestamp", "updated_timestamp", "expires", "country_code",
                "source_url", "metrics", "status", "has_source_conflict", "human_verified",
                "state", "source_severity", "issued_at", "ingested_timestamp",
            },
        ),
        # When the agency sent a corrected or updated message, that is its last update.
        **({"updated_timestamp": message["sent"]} if message.get("sent") != message.get("first_sent") else {}),
        "geometry": _geometry_kind(incident),
        "sender": message.get("sender"),
        "sent": message.get("first_sent"),
        # The agency's English wording, where its first message is in another language.
        "headline": next(
            (i["headline"] for i in message.get("info", [])
             if (i["language"] or "").lower().startswith("en")), None),
        "severity": final or incident.severity,
        "analysed": pkg is not None,
        "analysis_outdated": outdated,
        "needs_review": bool(pkg and pkg.get("requires_human_review")),
        "review_status": ((pkg or {}).get("review") or {}).get("status"),
        "running": _runs.get(incident.id, {}).get("state") == "running",
    }


def _find_incident(incident_id: str) -> IncidentReport:
    """A live incident, or one only known from an earlier analysis."""
    if incident_id in feed.incidents:
        return feed.incidents[incident_id]
    if incident_id in _pending:
        return _pending[incident_id]
    if incident_id in _package_cache:
        return IncidentReport(**_package_cache[incident_id]["incident"])
    if past := db.history_item(incident_id):
        return IncidentReport(**past)
    raise HTTPException(status_code=404, detail=f"Incident {incident_id} not found")


def _to_package(incident_id: str) -> AlertPackage:
    pkg = _package_cache.get(incident_id)
    if not pkg:
        raise HTTPException(status_code=404, detail="This incident has not been analysed yet")
    return AlertPackage(**pkg)


@app.get("/feed")
async def get_feed():
    """Everything the map shows: live incidents plus manual reports."""
    items = list(feed.incidents.values())
    items += [
        IncidentReport(**p["incident"])
        for i, p in _package_cache.items()
        if i.startswith("manual-") and i not in feed.incidents
    ]
    items += [i for k, i in _pending.items() if k not in _package_cache]
    items.sort(key=sort_key, reverse=True)
    return {
        "updated_at": feed.updated_at.isoformat() if feed.updated_at else None,
        "incidents": [_feed_item(i) for i in items],
    }


@app.get("/sources")
async def get_sources():
    return {
        "updated_at": feed.updated_at.isoformat() if feed.updated_at else None,
        "interval_s": FEED_INTERVAL_SECONDS,
        "automatic": FEED_ENABLED,
        "refreshing": feed.refreshing,
        "next_due": feed.next_due.isoformat() if feed.next_due else None,
        "ai_configured": bool(GROQ_API_KEY),
        "auth_required": ADMS_API_KEY is not None,
        "languages": LANGUAGES,
        "sources": list(feed.status.values()),
    }


@app.post("/feed/refresh", dependencies=[Depends(require_api_key), Depends(enforce_rate_limit)])
async def refresh_feed():
    await _announce_start()
    change = await feed.refresh()
    await _announce_feed(change)
    return {"added": len(change["added"]), "removed": len(change["removed"])}


# A place this close to the agency's outline counts as covered. A town is wider than
# its centre point, positions are rounded to about 1 km, and outlines are simplified.
EDGE_KM = 2.0


def _km_to_area(area, lat: float, lon: float) -> float:
    """Distance to the nearest edge, 0 inside. Longitude is shrunk so degrees are equal."""
    from shapely.affinity import scale
    from shapely.geometry import Point

    k = max(math.cos(math.radians(lat)), 0.01)
    flat = scale(area, xfact=k, yfact=1, origin=(0, 0))
    return min(flat.distance(Point((lon + turn) * k, lat)) for turn in (-360, 0, 360)) * 111.2


_shapes: dict[str, tuple[object, object]] = {}


def _kept_shape(incident_id: str, source, make):
    """A shape made from source, kept until the source is replaced."""
    kept = _shapes.get(incident_id)
    if kept is None or kept[0] is not source:
        if len(_shapes) > 3000:
            _shapes.clear()
        kept = _shapes[incident_id] = (source, make())
    return kept[1]


def _surely_beyond(area, lat: float, lon: float, km: float) -> bool:
    """True when even the box around the area is farther than km. Same scale as _km_to_area."""
    minx, miny, maxx, maxy = area.bounds
    k = max(math.cos(math.radians(lat)), 0.01)
    dy = max(miny - lat, 0, lat - maxy)
    dx = min(max(minx - x, 0, x - maxx) for x in (lon - 360, lon, lon + 360)) * k
    return math.hypot(dx, dy) * 111.2 > km


def _near(lat: float, lon: float, incidents: list[IncidentReport]) -> list[dict]:
    """
    Which warnings cover a place, and which are close. The agency's own outline
    decides when ADMS has it. Otherwise the area is an ADMS estimate.
    `edge` marks a place just outside an outline, which still counts as covered.
    """
    from shapely import contains_xy
    from shapely.geometry import shape

    out = []
    for incident in incidents:
        outline = _official_outline(incident)
        if outline:
            area = _kept_shape(incident.id, outline, lambda o=outline: shape(o))
            if _surely_beyond(area, lat, lon, 301):
                continue
            distance = _km_to_area(area, lat, lon)
            inside, edge = distance <= EDGE_KM, 0 < distance <= EDGE_KM
        elif incident.has_coordinates():
            distance, edge = haversine_distance_km(lat, lon, incident.lat, incident.lon), False
            if distance > 1500:
                continue
            done = _package_cache.get(incident.id) or {}
            drawn = None if _is_outdated(incident, done) else done.get("impact_zone_geojson")
            zone = shape(drawn) if drawn else _kept_shape(incident.id, incident, lambda i=incident: shape(zone_from_incident(i)[0]))
            # Zones may run past +/-180 (see geo_utils.unwrap_longitude).
            inside = any(contains_xy(zone, lon + turn, lat) for turn in (-360, 0, 360))
        else:
            continue
        if inside or distance <= 300:
            out.append({
                "id": incident.id, "inside": inside, "official": outline is not None, "edge": edge,
                "distance_km": round(distance),
            })
    return sorted(out, key=lambda r: (not r["inside"], r["distance_km"]))


@app.get("/near")
async def get_near(
    lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180)
):
    """Warnings whose area covers this place, then those within 300 km."""
    if feed.updated_at is None:
        # An empty list would read as "no warnings" when nobody has looked yet.
        raise HTTPException(status_code=503, detail="Warnings are still loading")
    return {"incidents": await asyncio.to_thread(_near, lat, lon, list(feed.incidents.values()))}


@app.get("/incidents/{incident_id}/context")
async def get_incident_context(incident_id: str):
    """
    What is known about the place without any AI: area, population and
    nearby facilities. Fast and free, so it loads on selection.
    """
    incident = _find_incident(incident_id)
    out = {"incident": incident.model_dump(mode="json"), "run": _runs.get(incident_id)}
    if not incident.has_coordinates():
        return out
    lat, lon = incident.lat, incident.lon

    def place_facts():
        # Once analysed, use the area the agents used. Working it out again
        # could give another size than the one the drafts were written for.
        done = _package_cache.get(incident_id) or {}
        if _is_outdated(incident, done):
            done = {}
        zone, radius = done.get("impact_zone_geojson"), done.get("affected_radius_km")
        official = incident.official_area_geojson is not None
        if not zone or not radius:
            zone, radius = zone_from_incident(incident)
            if outline := _official_outline(incident):
                zone, official = outline, True
        return {
            "zone": zone,
            "radius_km": radius,
            "zone_is_official": official,
            "population": population_in_zone(zone),
            "nearest_place": nearest_place(lat, lon),
            "facilities": find_nearest_resources(lat, lon, radius_km=min(radius, 100) + 30),
            "hospital_list": has_hospital_list(),
        }

    try:
        out.update(await asyncio.to_thread(place_facts))
    except Exception as e:
        logger.error(f"Context lookup failed for {incident_id}: {e!r}")
    return out


@app.get("/incidents/{incident_id}/official")
async def get_official_message(incident_id: str):
    """
    The agency's own CAP message and outline, unchanged. `message` is null
    when the source publishes no such file.
    """
    incident = _find_incident(incident_id)
    try:
        message = await asyncio.to_thread(messages.get, incident_id)
    except Exception as e:
        logger.warning(f"Official message for {incident_id} not read: {e!r}")
        raise HTTPException(status_code=502, detail="The agency's own message could not be read just now")
    return {
        "message": {k: v for k, v in message.items() if k != "outline"} if message else None,
        "outline": incident.official_area_geojson or (message or {}).get("outline"),
    }


def _zones(incidents: list[IncidentReport]) -> list[dict]:
    from shapely.geometry import mapping, shape

    out = []
    for i in incidents:
        kind = _geometry_kind(i)
        if kind not in ("official", "estimate"):
            continue
        area = shape(_official_outline(i) if kind == "official" else zone_from_incident(i)[0])
        out.append({
            "type": "Feature",
            # For the overview map only: about 1 km of tolerance.
            "geometry": mapping(area.simplify(0.01)),
            "properties": {"id": i.id, "official": kind == "official"},
        })
    return out


@app.get("/zones")
async def get_zones():
    """
    Areas to draw for every live alert. Events for which the source gave only
    a point are left out: ADMS will not draw an area nobody has stated.
    """
    features = await asyncio.to_thread(_zones, list(feed.incidents.values()))
    return {"type": "FeatureCollection", "features": features}


@app.get("/history")
async def get_history(days: int = Query(default=30, ge=1, le=365)):
    """Every alert this copy of ADMS has seen. It knows nothing from before it first ran."""
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()

    def build():
        items = []
        for body, first, last in db.history(since):
            incident = IncidentReport(**body)
            items.append({
                **_feed_item(incident), "first_seen": first, "last_seen": last,
                "active": incident.id in feed.incidents,
            })
        return {"starts": db.history_starts(), "days": days, "incidents": items, "checks": db.check_hours(since)}

    return await asyncio.to_thread(build)


@app.get("/incidents/{incident_id}/weather")
async def get_incident_weather(incident_id: str):
    """Separate from /context, so a slow weather service never delays the rest."""
    incident = _find_incident(incident_id)
    weather = await asyncio.to_thread(weather_fetcher.fetch_for_incident, incident)
    return {"weather": weather.model_dump(mode="json") if weather else None}


async def _run_analysis(incident: IncidentReport) -> None:
    run = _runs[incident.id]

    async def publish():
        await manager.broadcast({"type": "run", "data": run})

    async def on_progress(step: str, state: str, detail: str = ""):
        now, before = datetime.now(timezone.utc).isoformat(), run["steps"].get(step, {})
        times = {"started_at": before.get("started_at") or now}
        if state != "running":
            times["ended_at"] = now
        run["steps"][step] = {"state": state, "detail": detail, **times}
        await publish()

    try:
        async with _run_slots:
            pkg = await coordinator.process_incident(incident, on_progress=on_progress)
        if pkg is None:
            raise RuntimeError("Pipeline returned no result")
        _package_cache[incident.id] = pkg.model_dump()
        _pending.pop(incident.id, None)
        run["state"] = "done"
        db.record("agents", "analysed", incident.id, incident.title)
    except Exception as e:
        # Never echo the raw exception to clients (see the map endpoint).
        logger.exception(f"Analysis of {incident.id} failed: {e!r}")
        run["state"] = "failed"
        for step in run["steps"].values():
            if step["state"] == "running":
                step["state"] = "failed"
    await publish()


def _start_run(incident: IncidentReport) -> dict:
    if _runs.get(incident.id, {}).get("state") == "running":
        return _runs[incident.id]
    _runs[incident.id] = {
        "incident_id": incident.id,
        "state": "running",
        "steps": {s: {"state": "waiting", "detail": ""} for s in PIPELINE_STEPS},
    }
    # A copy: the pipeline edits the incident, and the feed's own copy must
    # keep showing what the source said.
    task = asyncio.create_task(_run_analysis(incident.model_copy(deep=True)))
    _run_tasks.add(task)
    task.add_done_callback(_run_tasks.discard)
    return _runs[incident.id]


@app.post(
    "/incidents/{incident_id}/analyse",
    status_code=202,
    dependencies=[Depends(require_api_key), Depends(enforce_rate_limit)],
)
async def analyse_incident(incident_id: str):
    """Start the agents. Progress arrives on /ws/live, or poll .../context."""
    incident = _find_incident(incident_id)
    # A new draft must be reviewed again, whatever happened to the last one.
    incident = incident.model_copy(update={"human_verified": False})
    return _start_run(incident)


@app.post(
    "/reports",
    status_code=202,
    dependencies=[Depends(require_api_key), Depends(enforce_rate_limit)],
)
async def submit_report(req: ReportRequest):
    """A field report typed by a person: becomes an incident and is analysed."""
    text = req.text.strip()
    raw = {"text": text, "title": textwrap.shorten(text.split("\n")[0], 90, placeholder="…"), "lat": req.lat, "lon": req.lon}
    if req.location.strip():
        raw["location"] = req.location.strip()
    incident = normalize(raw, "manual")
    if not incident:
        raise HTTPException(status_code=422, detail="Could not read that report")
    if incident.has_coordinates():
        incident.country_code = await asyncio.to_thread(country_at, incident.lat, incident.lon)
        if not req.location.strip():
            near = await asyncio.to_thread(nearest_place, incident.lat, incident.lon)
            if near:
                incident.location = f"{near['name']}, {near['country']}"
    _pending[incident.id] = incident
    db.record(req.reporter.strip() or "operator", "reported", incident.id, incident.title)
    return _start_run(incident)


@app.post(
    "/incidents/{incident_id}/translate",
    dependencies=[Depends(require_api_key), Depends(enforce_rate_limit)],
)
async def translate_alert(incident_id: str, req: TranslateRequest):
    if req.language not in LANGUAGES:
        raise HTTPException(status_code=400, detail="Unsupported language")
    pkg = _to_package(incident_id)
    try:
        text = await asyncio.to_thread(
            translator.translate, pkg.alert_sms, pkg.alert_social, req.language
        )
    except Exception as e:
        logger.error(f"Translation failed for {incident_id}: {e!r}")
        raise HTTPException(status_code=502, detail="Translation is unavailable right now")
    stored = _package_cache[incident_id]
    if (stored.get("alert_sms"), stored.get("alert_social")) != (pkg.alert_sms, pkg.alert_social):
        raise HTTPException(status_code=409, detail="The draft changed while it was being translated. Translate it again.")
    stored["translations"] = {**(stored.get("translations") or {}), req.language: text}
    _package_cache[incident_id] = stored
    return {"language": req.language, **text}


@app.get("/incidents/{incident_id}/cap.xml")
async def export_cap(incident_id: str):
    xml = build_cap(_to_package(incident_id))
    return Response(
        xml,
        media_type="application/cap+xml",
        headers={"Content-Disposition": f'attachment; filename="adms-{incident_id}.cap.xml"'},
    )


@app.get("/audit")
async def get_audit(limit: int = 100, incident_id: Optional[str] = None):
    return {"entries": db.audit(min(max(limit, 1), 500), incident_id)}


@app.get("/geocode")
async def geocode_place(q: str):
    coords, source = await asyncio.to_thread(geocode_with_source, q.strip()[:200])
    if not coords:
        raise HTTPException(status_code=404, detail="No place found with that name")
    near = await asyncio.to_thread(nearest_place, *coords)
    return {
        "lat": coords[0], "lon": coords[1], "precision": source,
        "country": near["country"] if near else None,
        "state": await asyncio.to_thread(state_at, *coords),
    }


# ─── Web app ──────────────────────────────────────────────────────────────────
@app.get("/", include_in_schema=False)
async def web_app():
    return FileResponse(WEB_DIR / "index.html", headers={"Cache-Control": "no-cache"})


@app.get("/sw.js", include_in_schema=False)
async def service_worker():
    # Served from the root because a service worker only controls its own folder.
    return FileResponse(
        WEB_DIR / "sw.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"}
    )


app.mount("/web", StaticFiles(directory=WEB_DIR), name="web")
# The public website. It is plain files, so GitHub Pages can serve it as well.
app.mount("/site", StaticFiles(directory=WEB_DIR.parent / "site", html=True), name="site")
