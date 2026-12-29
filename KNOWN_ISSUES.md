# Known Issues & Limitations
*Last updated: v3 (live feed and web app)*

## v3: current state

The sections below are the project's history. Where they disagree, this is
what is true now.

### Fixed in v3
- The NWS feed address had been shut down, so USGS was the only live source.
  There are now five, all without keys.
- Drafts gave India's 1078 helpline for incidents in every country, labelled UTC
  times as IST, and said resources were "deployed" when nothing had been.
- Population used India's average density everywhere, including the sea. It now
  adds up the GeoNames towns inside the zone.
- Wind-driven fire zones pointed the wrong way.
- USGS's tsunami flag turned earthquakes into tsunamis. The flag only means
  "check for a bulletin".
- Unknown hazards were treated as floods.
- An incident could be cited as its own precedent.
- Reviews and incidents were lost on restart. They are now in SQLite, along with
  an activity log.
- Analysing an incident blocked every other request.

### Current limits
- **Coverage:** NWS alerts without a mapped area are left out. Data Sources
  shows how many. GDACS sometimes times out; its last data is kept.
- **Population** counts towns only, not scattered rural homes.
- **Hospitals and NDRF bases** are India only, and their status is not known.
- **Notifications** arrive only while the app is open. There is no push server.
- **One server process:** the rate limiter and running analyses are in memory.
- **Names, not logins:** reviewers type their name. `ADMS_API_KEY` is one shared
  key. Add real accounts before official use.
- **Reading is open:** `ADMS_API_KEY` protects analysing, reporting and reviewing.
  It does not protect reading. With `--lan` or on a server, anyone who can reach
  ADMS can read field reports, drafts and the names in Activity History.
- **AI drafts use ADMS's own estimated area**, even where the agency drew an outline.
- **Borders** come from OpenStreetMap, which draws Jammu and Kashmir's as
  disputed. Check the legal position before publishing the map in India.
- **Translations** are by AI. Have a fluent speaker check them.
- **Docker image** was changed (torch removed) but has not been rebuilt.

## What this system is — and isn't
ADMS is **human-in-the-loop disaster decision support**, not an autonomous
emergency command system. It never auto-broadcasts an alert, never treats an
AI estimate as a confirmed fact, and never lets an AI assessment silently
override a severity derived from an authoritative source (USGS, NWS). Every
AI-generated output (summary, resource plan, alert draft) requires human /
official verification before use. See `README.md` → "Safety model" for
the mechanics.

## V2 Phase 1 — implemented
- **Source reliability tiers**: every incident now carries `source_tier` /
  `source_reliability` (`config/constants.py::SOURCE_RELIABILITY`). USGS/NWS
  are tier-1 authoritative; news is tier-3; manual entry is tier-4.
- **Severity reconciliation** (`tools/severity_engine.py`): an AI-inferred
  severity can never silently downgrade a tier-1 authoritative
  source-derived severity. Conflicts are recorded and trigger review.
- **Deterministic human-review gate** (`tools/human_review.py`): low
  classification confidence, compound events, severity conflicts, low-tier
  source + high severity, high population impact, or missing coordinates
  all set `requires_human_review=True` with explicit reasons — surfaced on
  the dashboard, not just logged.
- **Separated confidence dimensions**: source / classification / geospatial
  / population / resource confidence are tracked independently instead of
  one collapsed score.
- **Population estimates are now actually wired into the pipeline** (they
  previously existed in `tools/zone_mapper.py` but were never called from
  `coordinator.py`) and always ship with `method`, `confidence`, and
  `error_margin_pct` — never presented as census-quality data.
- **Impact zones are explicitly labeled "estimated"** on the map/legend —
  a geometric buffer/ellipse is not an official hazard boundary.
- **OSM-sourced resources** (hospitals, NDRF bases) carry
  `operational_status: UNKNOWN` — a mapped facility is never assumed to be
  currently operational.
- **Plugin architecture is now actually wired in**: `get_relevant_resources()`
  is enforced as a deterministic filter on the allocator's LLM output (not
  just a prompt instruction), and `get_specific_prompts()` now reaches the
  classifier/allocator system prompts.
- **Fixed real bugs found during audit**: the allocator was being called
  twice per incident (double LLM cost/latency, second call's result silently
  replaced the first); NWS incident IDs used Python's randomized string
  `hash()`, so the same alert got a different ID every process restart,
  breaking dedup reproducibility — now a stable SHA1-based ID.

## V2 Phase 2 — implemented
- **Deduplication + correlation** (`tools/deduplication.py`): reports of the
  same underlying event from different sources (e.g. a USGS quake + a news
  article about it) are merged into one canonical incident instead of
  creating separate feed entries. Matching requires same hazard type + time
  proximity, then spatial proximity OR a real (non-sentinel) matching
  location string OR meaningful text overlap. Merging never loses
  information: `sources` accumulates every contributing source,
  `correlated_incident_ids` tracks what was folded in, and severity is
  always the max of the merged incidents (never silently reduced).
- **Incident lifecycle enforcement** (`tools/incident_lifecycle.py`): status
  transitions are validated against an explicit allowed-transition graph
  (`config/constants.py::INCIDENT_STATUS_TRANSITIONS`) — no more jumping
  straight from DETECTED to CLOSED. A lone tier-1 authoritative report
  (USGS/NWS) self-confirms (DETECTED → VALIDATING → CONFIRMED); a tier-3/4
  report needs a second corroborating source to reach CONFIRMED.
- **Incident timeline**: every status change, severity reconciliation,
  human-review flag, and dedup merge is appended to
  `IncidentReport.timeline` — now rendered on the dashboard.
- **`SourceAggregator` robustness fix**: it previously constructed
  `NewsFetcher()` unconditionally in `__init__`, which raises if
  `NEWS_API_KEY` isn't set — meaning you couldn't even poll USGS+NWS-only
  without a news key configured. Now caught and degraded gracefully.
- **New `POST /ingest/poll` API endpoint**: closes a real gap — the
  dedup/correlation-aware `SourceAggregator.poll()` previously had no
  reachable entrypoint from the running API at all (only `coordinator.stream()`
  called it, and nothing called `stream()`). This endpoint polls sources,
  dedups/correlates, and runs the top N (by severity) through the full
  pipeline, capped by `max_incidents` to control LLM cost.

## V2 Phase 3 — implemented
- **Source conflict detection** (`tools/deduplication.py`): when two merged
  reports of the same event disagree on severity by 2+ levels (e.g. LOW vs
  CRITICAL — a 1-level gap is treated as normal cross-source noise), the
  incident is marked `has_source_conflict=True` and moved to `CONFLICTING`
  status instead of being silently resolved by taking the max and
  auto-confirming.
- **Claim-level grounding** (`tools/claim_validator.py`): numeric claims
  (casualty/impact figures) in the AI summary are checked against the
  source text — a number with no basis in the source (or in the system's
  own labeled population estimate) is flagged as `UNSUPPORTED`, which
  triggers human review. This is a coarse, deterministic number-matching
  check, not full semantic grounding — it catches the common, high-impact
  failure mode of an invented figure, not every possible hallucination.
- **Formal alert safety gate** (`tools/alert_safety_gate.py`):
  `AlertPackage.broadcast_ready` is now an explicit, inspectable field
  composed from human-review status, source conflicts, claim validation,
  and the SMS character limit. It structurally cannot become `True` until
  a human explicitly sets `incident.human_verified` — nothing in this
  pipeline sets that itself, formalizing (not just implying) that this
  system never auto-broadcasts.
- **Fixed a real bug**: `alert_generator.py` built its prompt from
  `incident.severity` (the pre-reconciliation, source-derived value)
  instead of the reconciled `severity_assessment.final_severity`. This
  meant that when the AI legitimately escalated a severity (e.g. from
  MEDIUM to CRITICAL based on details in the source text), the generated
  alert draft would still describe it as the lower, stale severity —
  the more dangerous direction for this kind of bug to point. Verified
  fixed with a direct prompt-content assertion test.

## V2 Phase 4 — implemented
- **Evidence threshold** (`tools/rag_utils.py`): `IncidentStore.search_similar`
  no longer hands the LLM whatever top-K ChromaDB happens to return —
  matches weaker than `max_distance=0.75` (cosine distance) are dropped
  entirely before reaching the prompt. Weak "similar" precedent is worse
  than no precedent; it invites the model to force a connection.
- **Reliability-aware reranking**: among retrieval results, more reliable
  sources (USGS/NWS) are mildly preferred over less reliable ones (manual
  entry) when semantic distances are close — never enough to override a
  genuinely much better semantic match, just a tiebreaker.
- **RAG confidence signal**: `AlertPackage.rag_confidence` and
  `confidence.resource_confidence` now reflect actual retrieval quality
  (HIGH only with 2+ strong matches, LOW with none) instead of a flat
  hardcoded value regardless of whether any relevant precedent existed.
- **Citations**: `AlertPackage.rag_citations` gives a structured,
  traceable list (source, source tier, similarity, snippet) of exactly
  which past incidents backed a resource recommendation — rendered on
  the dashboard so "why 4 search-and-rescue teams?" has a real answer.
- **Richer ChromaDB metadata**: every stored incident's metadata now
  includes `source_tier`, `source_reliability`, `status`, and
  `human_verified`, enabling the reliability-aware reranking above.

## V2 Phase 5 — implemented
- **Fixed a real bug**: fire incidents were supposed to get a wind-adjusted
  elliptical impact zone (`tools/zone_mapper.py::create_wind_ellipse`
  already existed), but `coordinator.py` called `zone_from_incident(incident)`
  with no wind arguments at all — the live `WeatherContext` fetched earlier
  in the same pipeline run was discarded after being turned into a prompt
  string. Every fire incident silently got a plain circle instead. Fixed
  and verified: a mocked 45km/h wind now correctly produces
  `geospatial_provenance.method == "wind_adjusted_ellipse"`.
- **Geospatial modularization**: `tools/geo_utils.py` and
  `tools/zone_mapper.py` each independently implemented `create_buffer_zone`
  (identical AEQD-projection logic) — `langchain_tools.py` used one copy,
  everything else used the other, with no guarantee they'd stay in sync.
  Consolidated into one implementation in `geo_utils.py`. Also removed a
  second, unused `RADIUS_MAP`/`get_impact_radius_km()` in `geo_utils.py`
  that duplicated (and could drift from) each `DisasterPlugin`'s
  `get_geo_parameters()` — and listed default radii for cyclone/tsunami/
  landslide, disaster types with no working plugin yet, implying support
  that doesn't actually exist.
- **Location-source tracking**: `IncidentReport.location_source` now
  records HOW coordinates were resolved (source-provided epicenter vs.
  live Nominatim geocode vs. coarse fallback-table city-center vs.
  unresolved), and `geospatial_confidence` is derived from this instead
  of a flat "0.7 if any coordinates exist" assumption.
- **`GeospatialProvenance`** on every `AlertPackage`: method, shape,
  radius, location precision, and an explicit `is_official_boundary`
  flag (always `False` in this system — nothing here sources an official
  hazard boundary) — rendered on the dashboard.
- **Honest vulnerability layer** (`VulnerabilityAssessment`): reports only
  what's actually derivable (nearby hospital/NDRF-base counts) and
  explicitly labels demographic/age-distribution data `UNAVAILABLE` rather
  than fabricating plausible-looking percentages — this system has no
  census dataset integrated.
- **Resource-discovery honesty**: `travel_time_min` is straight-line
  distance ÷ an assumed average speed, not a road-routing engine — this
  was already noted in a code comment but not in the popup text or the
  data itself. Added `travel_time_is_routed_estimate: False` to every
  resource result and reworded the map popup to say "NOT road-routed,
  may be inaccurate" explicitly.

## V2 Phase 6 — implemented
- **LLM call timeouts**: the Groq/AsyncGroq clients had no explicit
  timeout, and a stalled connection during `asyncio.gather(...,
  return_exceptions=True)` in the coordinator's parallel summarize+classify
  step wouldn't raise anything for that construct to catch — it would just
  hang forever. Added an explicit client timeout plus an `asyncio.wait_for`
  wrapper (defense in depth) on the async path; verified a simulated hang
  is correctly cut off and raised as `TimeoutError`.
- **NWS feed fetch timeout**: `feedparser.parse(url)` hands the URL to
  urllib internally, which has no timeout and can hang indefinitely on a
  stalled connection. Now fetched via `requests.get(..., timeout=...)`
  first, with the bytes handed to feedparser instead of the URL.
- **Plugin interface completed**: `get_aftereffects()` (secondary hazards
  to monitor) was defined on every plugin but never called anywhere in
  the pipeline — the same "dead hook" pattern found and fixed for
  `get_specific_prompts()`/`get_relevant_resources()` in Phase 1. Now
  wired into `AlertPackage.plugin_aftereffects` and shown on the
  dashboard. Added a new `DisasterPlugin.validate(incident) -> list[str]`
  hook — deterministic, disaster-specific self-consistency checks (e.g.
  "no magnitude figure found in this earthquake report") that feed into
  the human-review gate as `PLUGIN_VALIDATION_WARNING`.
- **Agent observability**: `AlertPackage.agent_executions` now records
  per-agent name/model/duration/success/error for every pipeline run —
  previously only present as transient structured log lines, not
  queryable after the fact via the API/dashboard. Rendered as an
  execution trace on the dashboard.
- **Formalized agent contracts** (`agents/contracts.py`): `runtime_checkable`
  `Protocol` definitions for each agent's actual input/output shape,
  checked by a live regression test (`tests/test_agent_contracts.py`) —
  if an agent's method is ever renamed or removed, this fails immediately
  instead of surfacing as an `AttributeError` deep in a live pipeline run.

## V2 Phase 7 — implemented
- **Review queue**: `GET /incidents/review-queue` lists every cached
  incident currently flagged `requires_human_review`, and the dashboard
  shows a live pending-review count plus a "Pending Review / Not
  Required" filter and a ⚑ badge on each incident card — previously
  review status was only visible per-incident after selecting it, with
  no aggregate view.
- **Actual approve/reject workflow**: `POST /incidents/{id}/review`
  (reviewer, decision, notes) is the *only* place `incident.human_verified`
  can become `True` in this system. Approving re-evaluates
  `broadcast_ready` immediately and clears the pending-review flag;
  rejecting never unlocks `broadcast_ready` (blocked by
  `NOT_HUMAN_VERIFIED` regardless). The dashboard's trust panel now has
  real Approve/Reject buttons wired to this endpoint instead of the
  review status being read-only.
- **Expert mode toggle**: gates only the purely technical/diagnostic
  "Agent Execution Trace" panel. Deliberately does NOT gate anything
  representing actual uncertainty (confidence chips, review reasons,
  severity conflicts, population estimate caveats) — hiding those behind
  a toggle would violate the "never hide uncertainty" design principle,
  so only debug-level detail is gated, not safety signals.
- **Fixed a real test-isolation bug found while building this**: a new
  test file that imported `api.main` under `unittest.mock.patch` passed
  in isolation but failed when run as part of the full suite, because
  `agents.coordinator`/`agents.allocator` had already been imported by
  earlier test files with different (and by-then-reverted) patch targets
  — classic "patch where it's used, not where it's defined." Fixed by
  patching `IncidentStore` at every actual construction site.

## V2 Phase 8 — implemented
- **Optional API-key auth**: `ADMS_API_KEY`, if set, requires a matching
  `X-API-Key` header on every mutating endpoint (`/process`,
  `/ingest/poll`, `/incidents/{id}/review`). Unset by default — a local
  or demo deployment keeps working exactly as before. Verified: gates
  return 401 before the handler runs (checked ahead of a 404 for an
  unknown incident id, confirming the dependency actually short-circuits).
- **Rate limiting**: `tools/rate_limiter.py`, a simple in-memory
  per-client-IP sliding window (default 20/min via `RATE_LIMIT_PER_MINUTE`),
  applied to `/process` and `/ingest/poll` — the two endpoints that
  trigger real, metered LLM API calls. In-memory / per-process only; a
  multi-worker deployment would need a shared store (Redis) instead —
  not implemented here, flagged as a real limitation, not silently assumed
  away.
- **Configurable CORS**: `CORS_ALLOWED_ORIGINS` (comma-separated). Unset
  still allows all origins (logged as a warning) to keep local/demo
  deployments working; set it to lock down anything else.
- **Sanitized error responses**: three endpoints were echoing raw
  exception text (`detail=f"...{e}"`) back to API clients. NewsAPI and
  OpenWeatherMap keys are passed as URL query parameters
  (`tools/news_fetcher.py`, `tools/weather_fetcher.py`), and a connection
  error's string representation can include the full request URL — so an
  unhandled fetch failure could have leaked a key to any client that
  triggered a 500. Full detail still goes to the server log; the client
  now gets a generic message.
- **Graceful shutdown**: an `on_shutdown` handler closes every active
  WebSocket connection cleanly (code 1001) instead of leaving clients on
  a hard-reset connection when the process receives SIGTERM.
- **`/health` hardened as a real liveness probe**: confirmed it makes no
  outbound network calls of its own — a health check depending on
  external services (Groq/NewsAPI/OWM/USGS) would make it slow or flaky
  for reasons unrelated to whether this process is actually up. Now also
  reports `groq_configured`, `auth_enabled`, `rate_limit_per_minute`.
- **Docker actually exists now**: `Dockerfile`, `docker-compose.yml`,
  `.dockerignore`, and `.env.example` were referenced throughout the
  README's Quick Start (`docker compose up -d`, `cp .env.example .env`)
  but none of these files existed in the repo — that Quick Start could
  never have worked. Built, and the image build itself surfaced two more
  real bugs (see below).
- **Two real bugs found while verifying the Docker build** (not
  hypothetical — the build failed until these were fixed):
  1. `torch` (a `sentence-transformers` dependency used only for local
     CPU embeddings) defaults to a CUDA-enabled wheel on Linux via plain
     PyPI, pulling ~2GB of unused NVIDIA libraries as its own transitive
     dependencies. Fixed via `--extra-index-url
     https://download.pytorch.org/whl/cpu`, confirmed installing
     `torch==2.13.0+cpu` instead.
  2. The first `requirements-lock.txt` (generated via `pip freeze` on
     the local long-lived dev venv) pinned `langchain-core==0.2.38`
     alongside `langchain-classic==1.0.3` — mutually unsatisfiable
     (`langchain-classic` requires `langchain-core>=1.2.19`). The build
     failed with `ResolutionImpossible`. This is exactly the kind of
     "works on my machine because of installation history, not because
     it's a coherent dependency set" trap a lock file is supposed to
     prevent. Regenerated from a genuinely clean `pip install -r
     requirements.txt` inside the actual Docker build instead of
     freezing the existing dev venv — see requirements-lock.txt's header
     comment for the regeneration procedure.
- **Fixed a real doc/code mismatch**: the README's API-keys table and
  tech-stack table both still said `OPENAI_API_KEY` / "OpenAI GPT-4o-mini"
  and "text-embedding-3-small" — the code has used Groq
  (`llama-3.1-8b-instant` / `llama-3.3-70b-versatile`) and local
  sentence-transformers embeddings (`all-MiniLM-L6-v2`) the entire time
  this audit has been looking at it. This was flagged during the Phase 1
  audit but not corrected until now.

## Known gaps — not yet implemented (V2 Phase 9+)
- No audit-log persistence (structured JSON logs exist per agent call, and
  incident timelines are now tracked in-memory, but nothing is written to a
  queryable, durable audit trail yet).
- No RAG claim-level grounding/citation validator — allocator recommendations
  are RAG-retrieved but not yet checked claim-by-claim against evidence.
- No API authentication, rate limiting, or CORS restriction (`allow_origins=["*"]`).
- No adversarial/prompt-injection test suite yet.
- Dead code not yet removed: `tools/geo_coder.py` is a byte-for-byte
  duplicate of `tools/geocoder.py`, unused — flagged for manual deletion.

## Functional Limitations

### Data Accuracy
- **NewsAPI Free Tier**: Returns articles up to 1 month old in developer mode.
  In production, the paid tier should be used for real-time news.
- **Hospital Data**: OSM data may be incomplete in rural areas. Urban hospitals
  are well-represented; rural clinics may be missing.
- **Population Estimate**: Uses area × average density formula — not actual
  census data. Error margin ±40% in urban areas, higher in rural.

### Geospatial
- **Wind Ellipse**: Fire zone ellipse uses a simplified stretch formula.
  Real fire spread depends on terrain, vegetation, humidity gradients
  that this model does not capture.
- **Coordinates**: Incidents from NewsAPI often lack lat/lon. Geocoder
  resolves ~80% of Indian city names; ambiguous or rural locations may fail.

### AI Agent Limitations
- **Hallucination Risk**: Summarizer uses low temperature (0.1) to minimise
  hallucination, but cannot be fully eliminated without human review.
  Always treat AI summaries as drafts requiring verification.
- **Allocator Resources**: Quantities are AI estimates based on historical
  precedent. Actual deployment must be decided by certified officials.
- **Classification Confidence**: ~10-15% of incidents get confidence < 0.7
  and are flagged for human review. The classifier handles compound events
  (earthquake + tsunami) but may miss rare compound types.
- **LLM Provider**: Uses Groq free tier (llama-3.3-70b-versatile).
  Daily token limit of 100,000 tokens may be hit during heavy testing.
  Switch to paid tier or OpenAI for production use.

### Performance
- **Pipeline Latency**: Target < 15s per incident. With slow API responses
  (Groq rate limits, OWM timeouts), some incidents may take 15-25s.
- **Batch Processing**: Incidents processed sequentially to avoid LLM
  rate limits. Not suitable for >50 simultaneous incidents without
  a message queue (Kafka/Redis recommended for production).
- **Map Size**: Each Folium map HTML is ~450-500KB. With many concurrent
  incidents, dashboard page weight becomes significant.

### Public advice and "Is my area affected?"
- Places are matched to the agency's own outline when ADMS has it, with 2 km
  of margin. Until an outline has been read, or when there is none, ADMS uses
  its own estimate, which can wrongly include or miss a place.
- Advice for floods, earthquakes, landslides, heat, rain, cold, cyclones and
  tsunamis is condensed from IMD and NDMA material. Avalanche, fire, volcano,
  drought, fog and thunderstorm advice is general and cites no source. Have a
  disaster management professional review all of it before public use.
- The translation check catches a changed hazard, a missing number or English
  left in. It does not judge tone or grammar.
- Rain radar covers most of India but not all of it. No rain shown can also
  mean no radar there.

## Production Gaps (not in scope for this project)
- No push notification system for real alerts
- No authentication or role-based access control
- No persistent audit log for human review decisions (in-memory only)
- No integration with official NDMA/IDRN alert systems
- Weather data not available for international incidents on free tier
- ChromaDB uses local sentence-transformers (not OpenAI embeddings) — semantic
  search quality slightly lower than production-grade embedding models

## Planned Improvements
- [ ] CyclonePlugin + TsunamiPlugin (Phase 6+ extension)
- [ ] Real census population density raster integration
- [ ] Caching layer (Redis) for weather + geocoder results
- [ ] Kafka consumer for high-volume production ingestion
- [ ] OpenAI embeddings for ChromaDB when budget allows
- [ ] WebSocket live feed for real-time incident streaming