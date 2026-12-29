# 🚨 ADMS: Agentic Disaster Management System

![Python](https://img.shields.io/badge/python-3.11-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![Tests](https://img.shields.io/badge/tests-218%20passing-brightgreen)

ADMS shows current disaster alerts for India and the world on one live map.
Open an incident and AI agents summarise it, suggest resources and draft the
SMS, social post and official report. A person then edits, approves or rejects
the drafts.

**It supports decisions and never sends an alert.** Every output is a draft.

![The Disaster Map, a 3D Earth with alerts](screenshots/app-map.png)

| Overview | Phone |
|---|---|
| ![Overview](screenshots/app-dashboard.png) | <img src="screenshots/app-phone.png" alt="Phone layout" width="220"> |

These pictures show saved sample alerts, not current ones.

## Start it

**Windows:** double-click `Start ADMS.bat`. The first run installs everything.

**Any system:**

```bash
python -m venv .venv
.venv/Scripts/activate          # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # add GROQ_API_KEY to turn on the AI agents
python run_app.py
```

The app opens in its own window at http://localhost:8000. To install it, open
Settings and choose Install (Chrome or Edge).

| Option | What it does |
|---|---|
| `--lan` | Lets other devices on your network open it, and read every report, draft and reviewer name |
| `--port 9000` | Uses another port |
| `--no-open` | Starts the server without a window |

The live map needs no keys. The AI agents need a free
[Groq key](https://console.groq.com). On first start ADMS downloads a 79 MB
model for finding similar past incidents; everything else works while it does.

For hospitals near an incident, run `python scripts/download_hospitals.py` once
(India only, from OpenStreetMap).

**Docker:** `docker compose up -d`, then open http://localhost:8000.

## What it does

- **Overview**: your place first, then the map, what is active and the state of
  each source. Colour is used only for severity.
- **Disaster Map**: a 3D Earth or a flat map with standard, dark, satellite,
  terrain and low-data looks, a list of the same alerts, and a slider that
  looks back through what ADMS recorded. India is set apart, any state can be
  opened, and a demonstration shows real alerts of 28 December 2026, clearly
  marked as not live. How it works: [docs/EARTH.md](docs/EARTH.md). A simple map replaces it on computers
  that cannot draw 3D.
- **Search** with Ctrl+K finds pages, alerts, places and guides.
- **Places compared**, and **exports** as CSV, PNG and CAP drafts.
- **Is my area affected?** Enter a town and the first thing on screen is the
  answer: the worst warning that may cover it, and when it starts or ends.
- **What to do**: each alert says what its colour asks of you, gives short do's
  and don'ts, and has one-tap emergency numbers in India. This works offline.
- **Listen** reads an alert aloud. **Share** sends the agency's own warning and
  link, never an AI draft.
- **Rain radar** on the map, from RainViewer.
- **Live feed** from five official sources, checked every five minutes. Reports
  of the same event from different agencies are merged.
- **Map and list** with severity in the IMD colour code, region, hazard and text
  filters, light and dark themes, and a phone layout.
- **Incident view** with the source's own words, the area, people living in
  towns inside it, current weather, and nearby hospitals and NDRF bases.
- **AI analysis on request** with each step shown as it runs.
- **Drafts** you can edit, translate into 12 Indian languages, copy, print, or
  export as a CAP 1.2 file marked `Draft`. A second model reads each translation
  back into English, and a changed hazard or number is flagged.
- **Review** by a named person. Decisions go in a permanent activity log.
- **Report an incident** in plain words, with a place name or a map mark.
- **My places** that notify you while the app is open.
- **Offline**: the last data stays readable and is clearly marked as old.

| Source | Covers |
|---|---|
| [NDMA SACHET](https://sachet.ndma.gov.in) | India: IMD, CWC and state authority warnings |
| [USGS](https://earthquake.usgs.gov) | Earthquakes worldwide |
| [GDACS](https://www.gdacs.org) | Major disasters worldwide |
| [NWS](https://www.weather.gov) | United States weather warnings |
| [NASA EONET](https://eonet.gsfc.nasa.gov) | Volcanoes, storms and fires seen from space |

Weather is from Open-Meteo, place names and populations from GeoNames
(CC BY 4.0), the map from OpenFreeMap and OpenStreetMap
contributors, and the satellite picture from NASA GIBS. Rain radar is from
[RainViewer](https://www.rainviewer.com/api.html), free for personal, educational
and small-scale use; a larger deployment needs its own arrangement.

Every licence, credit and outside service is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The redesign is described in
[docs/REDESIGN.md](docs/REDESIGN.md).

---

## 🛡 Safety model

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
  source-derived severity — for tier-1 authoritative sources (NDMA SACHET, USGS, GDACS, NWS),
  a lower AI assessment is recorded as a conflict and the authoritative
  value is kept, not overwritten.
- **A deterministic human-review gate** (`tools/human_review.py`) flags an
  incident — with explicit reasons — for low classification confidence,
  compound events, severity conflicts, high-severity incidents from
  low-reliability sources, high estimated population impact, or missing
  coordinates. The dashboard shows *why*, not just a flag.
- **Source reliability is tiered**, not uniform: `config/constants.py`
  defines official feeds as tier-1 authoritative down to manual entry as tier-4;
  a news article can never silently override an authoritative feed.
- **Impact zones say where they came from.** When the agency publishes a
  polygon, that is what you see. Otherwise the zone is an estimate, drawn
  dashed and labelled "not an official boundary".
- **Nothing in this codebase sends a public alert.** Alert generation
  produces SMS/social/official-report drafts only; broadcasting is a
  deliberately unimplemented, out-of-scope integration point.

See [KNOWN_ISSUES.md](KNOWN_ISSUES.md) for the current limits.

---

## 🏗 How it works

```
SACHET ─┐
USGS   ─┤                               ┌─ web app (map, review, reports)
GDACS  ─┼→ normalise → merge → SQLite ──┤
NWS    ─┤                               └─ REST API + WebSocket
EONET  ─┘
                 on request
incident → locate → summarise + classify → zone, weather, population
         → resource plan (with past incidents) → drafts → safety checks → review
```

- `web/` is plain JavaScript modules with MapLibre GL. There is no build step.
- `site/` is the public website. It borrows its styles, drawings and advice from
  `web/`. See it at http://localhost:8000/site/, or publish the repository root with
  GitHub Pages and open `/site/`.
- `tools/live_feed.py` polls the sources. Polling never uses AI quota.
- `agents/coordinator.py` runs the agents. If one fails, its step falls back to
  a labelled baseline and the rest continue.
- `api/main.py` serves the app and the API. Reference: http://localhost:8000/docs

| Part | Built with |
|---|---|
| Server | FastAPI, SQLite |
| AI | Groq (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`) |
| Similar incidents | ChromaDB with MiniLM on ONNX |
| Geography | GeoPandas, Shapely, PyProj |

## ⚙️ Settings

All settings are in [.env.example](.env.example). Set these before other people
can reach the server:

- **`ADMS_API_KEY`**: required to analyse, report and review. Without it, anyone
  who can open the page can do those things.
- **`RATE_LIMIT_PER_MINUTE`** (default 20): per address, for requests that use AI.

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

## 🧪 Tests

```bash
python -m pytest tests -q       # 218 tests, no network needed

# The screens, in Chrome, on a practice copy with saved sample alerts. It calls no
# source and no AI service. Run the first line in one window, the others in another.
python scripts/ui_check/practice.py
cd scripts/ui_check && npm install
npm run check -- http://localhost:8347 light,dark,phone,tablet
node earth.mjs http://localhost:8347 place         # then line, show, fail
npm run check -- http://localhost:8347 sizes,offline,map,response,choices,site,sitesizes,siteuse,speed
```

`scripts/smoke/` holds manual checks that call live APIs and use your quota.

The original Streamlit dashboard is still in `ui/dashboard.py`
([hosted demo](https://agentic-disaster-mgmt-swvejr5mynuab8flfgkmub.streamlit.app)).

## 📄 License

MIT. See [LICENSE](LICENSE). Everything made by others is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
