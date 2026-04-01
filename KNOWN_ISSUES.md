# Known Issues & Limitations
*Last updated after Phase 4 integration test*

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
- No audit log for human review decisions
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