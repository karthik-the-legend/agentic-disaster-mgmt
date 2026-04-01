# 🚨 ADMS — Agentic Disaster Management System

> A multi-agent AI system for real-time disaster classification, alert generation, and resource allocation — built in 25 days.

[![Python](https://img.shields.io/badge/Python-3.11+-3b82f6?style=flat-square&logo=python&logoColor=white)](https://python.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115-30d158?style=flat-square&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![Streamlit](https://img.shields.io/badge/Streamlit-1.35-ff4b4b?style=flat-square&logo=streamlit&logoColor=white)](https://streamlit.io)
[![ChromaDB](https://img.shields.io/badge/ChromaDB-RAG-ff9500?style=flat-square)](https://trychroma.com)

---

## 📸 Screenshots

### 1 · Main Dashboard — 3-Panel Command Centre
![Main Dashboard](screenshots/01_dashboard.png)
*Full 3-panel view with incidents loaded. CRITICAL incident selected, Folium impact map rendered with zone polygon and resource markers.*

### 2 · Impact Map — Zone Polygon + Hospital Markers
![Impact Map](screenshots/02_map.png)
*Folium map showing the 15 km affected radius, NDRF base locations, nearest hospitals, and popup detail cards.*

### 3 · Alert Detail — SMS + Resources + Summary
![Alert Detail](screenshots/03_alert_detail.png)
*Full alert detail card showing AI-generated summary, key facts, resource deployment plan, SMS alert preview (157 chars), and social media bulletin.*

### 4 · Manual Trigger — Mid-Processing
![Manual Trigger](screenshots/04_manual_trigger.png)
*Pasting a raw flood alert text — spinner showing "Running 5 agents in parallel…" with pipeline timing visible.*

### 5 · SMS Output — Generated Alert
![SMS Output](screenshots/05_sms_output.png)
*Generated SMS alert in the orange terminal box — 157/160 chars, with location, severity level, helpline number, and timestamp.*

### 6 · Agent Pipeline Status
![Agent Status](screenshots/06_agent_status.png)
*Right panel showing all 6 agents in READY state with average timing: Source Aggregator ~1.2s through Alert Generator ~2.1s.*

---

## 🏗 Architecture

```
Raw Alert Text
      │
      ▼
┌─────────────────────────────────────────────────┐
│              CoordinatorAgent                    │
│                                                  │
│  ┌───────────┐    ┌────────────┐                 │
│  │ Summarizer│    │ Classifier │  (async, ~4s)   │
│  └─────┬─────┘    └─────┬──────┘                 │
│        └────────┬────────┘                       │
│                 ▼                                │
│  ┌──────────────────────────┐                   │
│  │  ResourceAllocator + RAG │  (ChromaDB, ~5s)  │
│  └──────────────┬───────────┘                   │
│                 ▼                                │
│  ┌──────────────────────────┐                   │
│  │     AlertGenerator       │  (SMS/Social, ~2s)│
│  └──────────────────────────┘                   │
└─────────────────────────────────────────────────┘
      │
      ▼
  AlertPackage (JSON)
  ├── incident metadata
  ├── AI summary + key facts
  ├── classification + confidence %
  ├── resource deployment plan
  ├── SMS / social / official bulletins
  ├── Folium impact map HTML
  └── GeoJSON zone polygon
```

---

## 🚀 Quick Start

### Prerequisites
- Python 3.11+
- An Anthropic API key

### 1 · Clone & install
```bash
git clone https://github.com/YOUR_USERNAME/agentic-disaster-management.git
cd agentic-disaster-management
python -m venv venv

# Windows
venv\Scripts\activate.bat

# macOS / Linux
source venv/bin/activate

pip install -r requirements.txt
```

### 2 · Set your API key
```bash
# Windows
set ANTHROPIC_API_KEY=sk-ant-...

# macOS / Linux
export ANTHROPIC_API_KEY=sk-ant-...
```

Or create a `.env` file:
```
ANTHROPIC_API_KEY=sk-ant-...
```

### 3 · Start the FastAPI backend
```bash
uvicorn api.main:app --host 0.0.0.0 --port 8000 --reload
```
API docs available at: http://localhost:8000/docs

### 4 · Start the Streamlit dashboard
```bash
# In a second terminal (with venv active)
streamlit run ui/dashboard.py
```
Dashboard opens at: http://localhost:8501

---

## 🔌 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET`  | `/health` | API status, agent readiness, DB count |
| `GET`  | `/incidents` | Last 30 incidents — supports `?severity=critical&disaster_type=flood` |
| `GET`  | `/incidents/{id}` | Full AlertPackage for a specific incident |
| `GET`  | `/incidents/{id}/map` | Folium map HTML for embedding |
| `POST` | `/process` | Run full agent pipeline on raw alert text |
| `WS`   | `/ws/live` | WebSocket stream of new incidents in real time |

### Example: trigger an incident
```powershell
# PowerShell
$body = @{ text = "7.2 earthquake near Delhi, buildings collapsed"; location = "Delhi" } | ConvertTo-Json
Invoke-RestMethod -Uri "http://localhost:8000/process" -Method POST -ContentType "application/json" -Body $body
```

```bash
# bash / curl
curl -X POST http://localhost:8000/process \
  -H "Content-Type: application/json" \
  -d '{"text": "7.2 earthquake near Delhi, buildings collapsed", "location": "Delhi"}'
```

---

## 🤖 Agent Pipeline

| Agent | Role | Avg Time |
|-------|------|----------|
| 📰 Source Aggregator | Normalise raw text into `IncidentReport` schema | ~0.1s |
| 📝 Summarizer | Extract summary + key facts via Claude | ~3.8s |
| 🔍 Classifier | Classify disaster type + severity with confidence % | ~3.6s |
| 📦 Resource Allocator | RAG-backed resource deployment plan | ~5.2s |
| 📢 Alert Generator | Generate SMS (≤160 chars), social, and official bulletin | ~2.1s |
| 🗺 Map Generator | Folium impact zone map with GeoJSON polygon | ~0.8s |

**Total pipeline: ~4–8 seconds end-to-end** (Summarizer + Classifier run in parallel)

---

## 📁 Project Structure

```
agentic-disaster-management/
├── agents/
│   ├── coordinator.py        # Orchestrates all agents
│   ├── summarizer.py
│   ├── classifier.py
│   ├── resource_allocator.py
│   └── alert_generator.py
├── api/
│   └── main.py               # FastAPI — 6 endpoints + WebSocket
├── config/
│   └── schemas.py            # Pydantic models: IncidentReport, AlertPackage
├── tools/
│   ├── normalizer.py         # Raw text → IncidentReport
│   ├── incident_store.py     # ChromaDB persistence
│   ├── map_generator.py      # Folium map HTML
│   ├── zone_mapper.py        # GeoJSON impact zone
│   └── resource_finder.py   # Nearest resource lookup
├── ui/
│   ├── dashboard.py          # Streamlit 3-panel dashboard
│   └── styles.py
├── data/
│   └── mock_incidents.json   # 20 sample incidents for demo
├── screenshots/              # README screenshots (6 images)
├── .streamlit/
│   └── config.toml           # Dark theme config
├── requirements.txt
└── README.md
```

---

## 📦 Tech Stack

| Layer | Technology |
|-------|-----------|
| AI / LLM | Anthropic Claude (claude-sonnet-4-6) |
| Agent Framework | Custom multi-agent coordinator (asyncio) |
| Vector DB | ChromaDB (RAG for resource allocation) |
| Backend API | FastAPI + WebSocket |
| Frontend | Streamlit (custom CSS, Folium maps) |
| Geocoding | Custom lat/lon normalizer |
| Maps | Folium + Leaflet.js |

---

## ⚙️ Configuration

`.streamlit/config.toml`:
```toml
[theme]
primaryColor       = "#3b82f6"
backgroundColor    = "#080b14"
secondaryBackgroundColor = "#0d1123"
textColor          = "#e2e8f8"
font               = "sans serif"

[server]
port     = 8501
headless = true
```

---

## 📝 License

MIT — free to use, adapt, and build on.

---

> Built as a 25-day agentic AI engineering challenge.
> All AI outputs are suggestions only — **human verification required before any real-world deployment.**