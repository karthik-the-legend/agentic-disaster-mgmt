# Known Issues & Limitations
*Last updated: V2 Phase 1 (safety/provenance foundation)*

## What this system is — and isn't
ADMS is **human-in-the-loop disaster decision support**, not an autonomous
emergency command system. It never auto-broadcasts an alert, never treats an
AI estimate as a confirmed fact, and never lets an AI assessment silently
override a severity derived from an authoritative source (USGS, NWS). Every
AI-generated output (summary, resource plan, alert draft) requires human /
official verification before use. See `README.md` → "V2 safety model" for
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

## Known gaps — not yet implemented (V2 Phase 2+)
- No incident deduplication / cross-source event correlation engine yet
  (same earthquake reported by USGS + 3 news articles still creates
  separate incidents).
- No formal incident lifecycle state machine enforcement.
- No audit-log persistence (structured JSON logs exist per agent call, but
  nothing is written to a queryable audit trail yet).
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