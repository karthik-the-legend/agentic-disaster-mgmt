# 🚨 Agentic Disaster Management System

![Python](https://img.shields.io/badge/python-3.11-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![Tests](https://img.shields.io/badge/tests-32%20passing-brightgreen)
![Last Commit](https://img.shields.io/github/last-commit/karthik-the-legend/agentic-disaster-mgmt)
[![Live Demo](https://img.shields.io/badge/🚀_Live_Demo-Streamlit-orange)](https://karthik-the-legend-adms-dashboard.streamlit.app)

🔗 **[Live Dashboard](https://karthik-the-legend-adms-dashboard.streamlit.app)**

> **In the first 30 minutes of a disaster, the bottleneck isn't resources — it's information.
> This system deploys 5 AI agents in parallel to convert raw alert chaos into actionable
> intelligence — geospatially-mapped resource plans, broadcast-ready alerts, and interactive
> incident maps — in under 15 seconds.**

---

## 🎬 Live Demo

🔗 **[Live Demo](https://img.shields.io/badge/🚀_Live_Demo-Streamlit-orange)
** | 📹 **[2-min Demo Video](https://karthik-the-legend-adms-dashboard.streamlit.app)**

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
| LLM | OpenAI GPT-4o-mini / GPT-4o |
| Agent Framework | LangChain + Custom BaseAgent |
| Vector Store | ChromaDB + text-embedding-3-small |
| Geospatial | GeoPandas, Folium, Shapely, PyProj |
| API | FastAPI + WebSocket |
| Dashboard | Streamlit |
| Data Sources | NewsAPI, USGS, OpenWeatherMap, OSM Overpass |
| Deploy | Docker, Streamlit Community Cloud |

---

## ⚡ Quick Start

### Option 1: Docker (Recommended)
```bash
git clone https://github.com/YOUR_USERNAME/agentic-disaster-mgmt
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
| `OPENAI_API_KEY` | $5 trial credit | [platform.openai.com](https://platform.openai.com) |
| `NEWS_API_KEY` | 100 req/day | [newsapi.org](https://newsapi.org) |
| `WEATHER_API_KEY` | 60 req/min | [openweathermap.org](https://openweathermap.org) |
| `USGS_API_URL` | Free, no key | [earthquake.usgs.gov](https://earthquake.usgs.gov) |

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
│   └── main.py                 # FastAPI — 8 endpoints + WebSocket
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
├── tests/                      # 32 pytest tests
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
# Expected: 32 passed
```

---

## 📄 License

MIT — see [LICENSE](LICENSE)

---

*Built in 30 days · ADMS v1.0.0 · AI outputs require human verification in production*