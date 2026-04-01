# 5-Minute Demo Script — ADMS
> Agentic Disaster Management System · Phase 5 Complete

---

## 🎯 Killer Opening Line — Memorize This Word for Word

> *"In the first 30 minutes of a disaster, the bottleneck isn't resources —
> it's information. Emergency coordinators are drowning in unstructured news,
> tweets, and government alerts. This system deploys 5 AI agents in parallel
> to convert that chaos into actionable intelligence — a geospatially-mapped
> resource plan, three broadcast-ready alerts, and an interactive incident map
> — in under 15 seconds."*

**Then. Hit. The demo. No more talking.**

---

## ✅ Pre-Demo Checklist (run 5 minutes before)

- [ ] FastAPI running: `uvicorn api.main:app --port 8000`
- [ ] Streamlit running: `streamlit run ui/dashboard.py --port 8501`
- [ ] 5 mock incidents loaded (click **LOAD MOCK INCIDENTS**)
- [ ] CRITICAL earthquake incident visible in feed
- [ ] Browser at 100% zoom, window maximized
- [ ] Code editor open on `agents/plugins/flood.py`
- [ ] This script open on a second screen or printed

---

## ⏱ Timestamp Guide

| Time | Action | Say |
|------|--------|-----|
| 0:00 | Show dashboard | "Live data from NewsAPI + USGS right now" |
| 0:45 | Click CRITICAL earthquake | "96km zone — M6.4 × 15km formula" |
| 1:30 | Show map popup + alert detail | "5 hospitals, travel times, resource plan" |
| 2:30 | Paste flood text into trigger | Read out the text |
| 2:45 | Click RUN PIPELINE | "Summarizer + Classifier run in parallel" |
| 3:10 | Show 12s result | "157-char SMS ready to broadcast" |
| 3:30 | Show plugins code | "Adding disaster types: zero core changes" |
| 4:20 | Architecture walkthrough | "5 agents, error isolation, RAG-grounded" |
| 4:55 | Stop and let them ask | — silence — |

---

## 📋 Full Walkthrough — Every Second Planned

### 0:00 — Open Dashboard
Open dashboard at `localhost:8501`. Show the full 3-panel layout with 5 incidents loaded.

> *"This is pulling real data from NewsAPI and USGS right now. The left panel
> shows our live incident feed. Red means CRITICAL — something needs immediate action."*

---

### 0:45 — Click a CRITICAL Earthquake Incident
Click the CRITICAL earthquake in the feed. Watch the map load in the centre panel.

> *"I click here — the system immediately renders an interactive impact map.
> That red circle is the affected zone: 96km radius because it's a magnitude
> 6.4 earthquake. The blue markers are the 5 nearest hospitals. The green
> marker is the NDRF battalion 120km away."*

---

### 1:30 — Show Map Popup + Alert Detail Card
Hover over a hospital marker to show the popup. Scroll down to the Alert Detail card.

> *"Each marker has an instant popup: name, distance from epicentre, estimated
> travel time at Indian road speeds. Below the map: the AI-generated summary,
> 6 key facts extracted, and the prioritized resource allocation plan —
> 40 search-rescue teams, 20 medical teams, 10 helicopters. Priority 1 to Priority 5."*

---

### 2:30 — Paste Text into Manual Trigger
Paste the following into the Manual Trigger textarea:

```
Heavy flooding reported in Adyar River basin, Chennai. Water level 2 meters
above danger mark. 50,000 residents in low-lying Kotturpuram affected.
NDMA has issued red alert. NDRF teams being deployed.
```

---

### 2:45 — Click RUN PIPELINE
Click **⚡ RUN AGENT PIPELINE**. Watch the spinner: *"5 agents running in parallel…"*

> *"I've pasted raw alert text. No classification, no structure, no coordinates.
> I click Run. The Summarizer and Classifier run in parallel — that's asyncio
> cutting latency. The Allocator pulls 3 similar past incidents from the vector
> store and uses them as historical precedent."*

---

### 3:10 — Pipeline Completes (~12 seconds)
Show the SMS alert in the orange box. New incident appears in the feed.

> *"12 seconds. Complete AlertPackage: classified as FLOOD with 96% confidence,
> 6 resource recommendations, and here — the SMS alert, 157 characters, ready
> to broadcast to emergency services. The incident automatically appears in the
> live feed."*

---

### 3:30 — Switch to Code Editor
Open `agents/plugins/flood.py`. Show the class.

> *"Here's the architecture decision I'm proud of. Adding a new disaster type —
> Cyclone, Tsunami, Landslide — requires zero changes to the core pipeline.
> You just subclass DisasterPlugin, implement 4 methods, register in
> plugin_registry.py. That's it. The coordinator automatically loads the right
> plugin based on the classifier's output."*

---

### 4:20 — Architecture Walkthrough
Open README or draw on whiteboard: the 5-agent pipeline diagram from memory.

> *"Five agents. SourceAggregator pulls from NewsAPI, USGS, and NWS. Normalizer
> creates clean IncidentReports. Summarizer and Classifier run in parallel —
> that's a 30% latency saving. Allocator does RAG retrieval from ChromaDB before
> every LLM call — grounded recommendations, not hallucinated guesses.
> AlertGenerator produces SMS, social media, and official NDMA-format reports.
> Coordinator orchestrates the whole thing with error isolation — if any agent
> fails, the pipeline degrades gracefully, never crashes."*

---

### 4:55 — Stop. Smile. Let Them Ask.
> *Say nothing. Let the dashboard speak.*
>
> If silence continues after 5 seconds:
> *"I can walk through any part of the system in detail, or show you the
> LangChain ReAct agent which autonomously decides which tools to call."*

---

## 💬 Top 5 Interview Questions — Answers Ready

### 1. "How do you prevent hallucination?"
> Summarizer uses `temperature=0.1`. Allocator does RAG retrieval from ChromaDB
> before every LLM call — grounded in real historical data. AlertGenerator
> enforces character limits programmatically, never trusts the LLM to count.

---

### 2. "How would you scale this to 1,000 incidents/minute?"
> Replace in-memory cache with Redis. Add a Kafka consumer queue for ingestion.
> Run the coordinator with a concurrent worker pool using `asyncio.gather()`.
> Each agent is stateless — horizontal scaling is straightforward.

---

### 3. "Why ChromaDB over a regular database?"
> SQL needs exact keyword matches. ChromaDB uses embeddings — it finds that
> *"inundation in Brahmaputra valley"* is semantically similar to *"flood in
> Assam"* without any keyword overlap. That's RAG, not search.

---

### 4. "What's the confidence threshold and why 0.7?"
> Below 0.7, classifier uncertainty is too high to confidently route to the
> right plugin. The incident is flagged for human review and gets a warning
> prepended to the official report. Human-in-the-loop by design.

---

### 5. "How do you handle compound events like earthquake + tsunami?"
> ClassifierAgent returns `primary_type` and `secondary_type`. Coordinator loads
> the primary plugin for resource allocation, but AlertGenerator receives both
> classifications and includes tsunami warnings for all coastal events.

---

## 📝 Backup Manual Trigger Text

Copy-paste this if live typing feels risky:

```
Heavy flooding reported in Adyar River basin, Chennai. Water level 2 meters
above danger mark. 50,000 residents in low-lying Kotturpuram affected.
NDMA has issued red alert. NDRF teams being deployed.
```

---

## ✅ Phase 5 Master Checklist

- [ ] FastAPI serves all 6 endpoints — Swagger UI at `localhost:8000/docs` works
- [ ] Streamlit dashboard loads at `localhost:8501` with dark emergency theme
- [ ] 3-panel layout: incident feed left, map centre, agent status right
- [ ] Mock incidents load with correct severity badges: 🔴 CRITICAL 🟠 HIGH 🟡 MEDIUM
- [ ] Clicking CRITICAL earthquake: Folium map loads with dark tile, zone polygon, hospital markers
- [ ] Manual trigger: flood text → complete AlertPackage in <15 seconds, SMS in orange box
- [ ] Severity + type filters reduce the incident feed correctly
- [ ] 6 screenshots taken and embedded in README with proper alt text
- [ ] `DEMO_SCRIPT.md` committed — pre-demo checklist, timestamp guide, 5 Q&A answers
- [ ] Full 5-minute demo rehearsed twice — under 5 minutes both times

---

## 🚀 Final Commit

```bash
python -m pytest tests/ -v          # all pass
git add .
git commit -m "feat: Phase 5 complete — FastAPI + Streamlit dashboard + demo script"
git push origin main
```

---

*ADMS v1.0.0 · Day 26 · AI outputs require human verification in production*