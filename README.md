# 🚨 Agentic Disaster Management System

![Python](https://img.shields.io/badge/python-3.11-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![Tests](https://img.shields.io/badge/tests-147%20passing-brightgreen)
![Last Commit](https://img.shields.io/github/last-commit/karthik-the-legend/agentic-disaster-mgmt)
[![Live Demo](https://img.shields.io/badge/🚀_Live_Demo-Streamlit-orange)](https://agentic-disaster-mgmt-swvejr5mynuab8flfgkmub.streamlit.app)

🔗 **[Live Dashboard](https://agentic-disaster-mgmt-swvejr5mynuab8flfgkmub.streamlit.app)**

> **In the first 30 minutes of a disaster, the bottleneck isn't resources — it's information.
> This system deploys 5 AI agents in parallel to convert raw alert chaos into actionable
> intelligence — geospatially-mapped resource plans, broadcast-ready alerts, and interactive
> incident maps — in under 15 seconds.**

**This is human-in-the-loop disaster decision support — not an autonomous
emergency command system.** ADMS never auto-broadcasts an alert to the
public; every output is a draft requiring human/official verification.

---

## 🛡 V2 safety model

ADMS distinguishes what it *knows* from what it *estimates* from what it
*infers*, and never collapses that distinction:

| Kind | Example | Where it's tracked |
|---|---|---|
| Source-reported fact | "USGS reports M6.2 earthquake" | `IncidentReport.source`, `source_tier` |
| Model-estimated | "Estimated affected population: ~82,000" | `PopulationEstimate` (always ships `method` + `confidence` + `error_margin_pct`) |
| AI-generated draft | "Recommended: 12 ambulances" | `ResourceRecommendation` + `ai_disclaimer`, never auto-sent |

Concretely:
- **Severity can't be silently downgraded by an LLM.** `tools/severity_engine.py`
  reconciles the AI's own risk assessment against the incident's
  source-derived severity — for tier-1 authoritative sources (USGS, NWS),
  a lower AI assessment is recorded as a conflict and the authoritative
  value is kept, not overwritten.
- **A deterministic human-review gate** (`tools/human_review.py`) flags an
  incident — with explicit reasons — for low classification confidence,
  compound events, severity conflicts, high-severity incidents from
  low-reliability sources, high estimated population impact, or missing
  coordinates. The dashboard shows *why*, not just a flag.
- **Source reliability is tiered**, not uniform: `config/constants.py`
  defines USGS/NWS as tier-1 authoritative down to manual entry as tier-4;
  a news article can never silently override an authoritative feed.
- **Impact zones are always labeled "estimated"** — a geometric
  buffer/ellipse, not an official hazard boundary — both on the map legend
  and in the underlying `AlertPackage`.
- **Nothing in this codebase sends a public alert.** Alert generation
  produces SMS/social/official-report drafts only; broadcasting is a
  deliberately unimplemented, out-of-scope integration point.

See [KNOWN_ISSUES.md](KNOWN_ISSUES.md) for what's implemented vs. what's
still on the roadmap (dedup/correlation engine, audit-log persistence, RAG
claim validation, API auth — tracked there phase by phase).

---

## 🎬 Live Demo

🔗 **[Live Demo](https://agentic-disaster-mgmt-swvejr5mynuab8flfgkmub.streamlit.app)** | 📝 **[Demo walkthrough script](DEMO_SCRIPT.md)**

![Dashboard Screenshot](screenshots/01_dashboard.png)

---

## 🏗 Architecture

```
Data Sources          Agent Pipeline              Outputs
─────────────────     ───────────────────────     ─────────────────
NewsAPI (live)  ─┐                                AlertPackage JSON
USGS Earthquake ─┼→ Normalizer → Summarizer ─┐   SMS Alert (160ch)
NWS RSS Alerts  ─┘              Classifier  ─┼→ Official Report
                                    ↓         │   Folium Map (HTML)
WeatherContext ──────→ Allocator (RAG) ───────┘   WebSocket Stream
ChromaDB Vectors ────→ Alert Generator
```

**Key design decisions:**
- Summarizer + Classifier run in **parallel** with `asyncio.gather()` → ~30% latency saving
- Allocator performs **RAG retrieval** from ChromaDB before every LLM call → grounded recommendations, not hallucinations
- **Plugin architecture** (`FloodPlugin`, `EarthquakePlugin`, `FirePlugin`) → zero core changes to add new disaster types
- **Error isolation** at every pipeline step → system degrades gracefully, never crashes

---

## 🛠 Tech Stack

| Category | Technology |
|---|---|
| LLM | Groq (`openai/gpt-oss-20b` fast / `openai/gpt-oss-120b` smart — set via `GROQ_MODEL_FAST` / `GROQ_MODEL_SMART`) |
| Agent Framework | LangChain + Custom BaseAgent |
| Vector Store | ChromaDB + local sentence-transformers (all-MiniLM-L6-v2) |
| Geospatial | GeoPandas, Folium, Shapely, PyProj |
| API | FastAPI + WebSocket |
| Dashboard | Streamlit |
| Data Sources | NewsAPI, USGS, OpenWeatherMap, OSM Overpass |
| Deploy | Docker / docker-compose, Streamlit Community Cloud, Render blueprint (`render.yaml`) |

---

## ⚡ Quick Start

### Option 1: Docker (Recommended)
```bash
git clone https://github.com/karthik-the-legend/agentic-disaster-mgmt
cd agentic-disaster-mgmt
cp .env.example .env          # Add your API keys
docker compose up -d
# API:       http://localhost:8000/docs
# Dashboard: http://localhost:8501
```

### Option 2: Local Development
```bash
python -m venv .venv && source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env          # Add your API keys

# Terminal 1 — FastAPI backend
uvicorn api.main:app --reload --port 8000

# Terminal 2 — Streamlit dashboard
streamlit run ui/dashboard.py --server.port 8501
```

---

## 🔑 API Keys Required

| Key | Free Tier | Register At |
|---|---|---|
| `GROQ_API_KEY` | Free tier (gpt-oss-20b / 120b) | [console.groq.com](https://console.groq.com) |
| `NEWS_API_KEY` | 100 req/day | [newsapi.org](https://newsapi.org) |
| `WEATHER_API_KEY` | 60 req/min | [openweathermap.org](https://openweathermap.org) |
| `USGS_API_URL` | Free, no key | [earthquake.usgs.gov](https://earthquake.usgs.gov) |

See [.env.example](.env.example) for the full list, including optional
API auth/rate-limiting/CORS settings (see "🔒 Deployment security" below).

---

## 🔒 Deployment security (V2 Phase 8)

All of the following are **optional** and unset by default, so a local or
demo deployment keeps working exactly as before:

- **`ADMS_API_KEY`** — if set, every mutating endpoint (`/process`,
  `/ingest/poll`, `/incidents/{id}/review`) requires a matching
  `X-API-Key` header. Read-only endpoints (`/health`, `/incidents`, …)
  are never gated.
- **`RATE_LIMIT_PER_MINUTE`** (default 20) — per-client-IP sliding-window
  limit on `/process` and `/ingest/poll`, the two endpoints that trigger
  real LLM API calls. In-memory, per-process — a multi-worker deployment
  would need a shared store (Redis) instead; see [KNOWN_ISSUES.md](KNOWN_ISSUES.md).
- **`CORS_ALLOWED_ORIGINS`** — comma-separated allowlist. Unset allows
  all origins (fine for a local/demo setup); set it for anything else.

The API also closes cleanly on shutdown (closes active WebSocket
connections rather than dropping them) and `/health` never makes an
outbound network call itself, so it stays fast and reliable as a
liveness/readiness probe.

---

## 🔌 Extending — Adding a New Disaster Type

```python
# agents/plugins/cyclone.py
from agents.plugins.base import DisasterPlugin

class CyclonePlugin(DisasterPlugin):
    @property
    def disaster_type(self): return DisasterType.CYCLONE
    def get_specific_prompts(self): return {"allocator": "Consider storm surge..."}
    def get_relevant_resources(self): return ["evacuation_buses", "medical_teams"]
    def get_geo_parameters(self): return {"default_radius_km": 100.0, "shape": "circle"}

# config/plugin_registry.py — add one line:
"cyclone": CyclonePlugin(),
```

**That's it. Zero changes to the core pipeline.**

---

## 📸 Screenshots

| Dashboard | Map View | Alert Detail |
|---|---|---|
| ![Dashboard](screenshots/01_dashboard.png) | ![Map](screenshots/02_map.png) | ![Alert](screenshots/03_alert_detail.png) |

---

## 📁 Project Structure

```
agentic-disaster-mgmt/
├── agents/
│   ├── base.py                 # BaseAgent with error isolation
│   ├── coordinator.py          # Orchestrates all 5 agents
│   ├── summarizer.py
│   ├── classifier.py
│   ├── allocator.py            # RAG-grounded resource allocation
│   ├── alert_generator.py
│   └── plugins/                # Disaster-type plugins
│       ├── base.py
│       ├── flood.py
│       ├── earthquake.py
│       └── fire.py
├── api/
│   └── main.py                 # FastAPI — 9 endpoints + WebSocket
├── config/
│   ├── schemas.py              # Pydantic models
│   └── plugin_registry.py
├── tools/
│   ├── normalizer.py
│   ├── zone_mapper.py          # Shapely buffer zones
│   ├── map_generator.py        # Folium interactive maps
│   └── resource_finder.py      # OSM hospital/NDRF lookup
├── ui/
│   └── dashboard.py            # Streamlit 3-panel dashboard
├── tests/                      # 147 offline pytest tests
├── scripts/
│   └── smoke/                  # manual live-API checks (not run by pytest)
├── data/
│   └── mock_incidents.json
├── Dockerfile
├── docker-compose.yml
├── .env.example
└── DEMO_SCRIPT.md
```

---

## ⚠️ Known Limitations

- NewsAPI free tier returns articles up to 1 month old
- Population estimates use area × density approximation, not census data
- Batch processing is sequential (not parallel) to avoid API rate limits

See [KNOWN_ISSUES.md](KNOWN_ISSUES.md) for full details.

---

## 🧪 Running Tests

```bash
python -m pytest tests/ -v --tb=short
# Expected: 147 passed
```

`scripts/smoke/` holds manual end-to-end checks that call live APIs and use
your API quota. Run them from the repo root as modules, e.g.
`python -m scripts.smoke.pipeline`.

---

## 📄 License

MIT — see [LICENSE](LICENSE)

---

*Built in 30 days · ADMS v1.0.0 · AI outputs require human verification in production*