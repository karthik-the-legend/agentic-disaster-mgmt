import logging
from config.constants import SEVERITY_ORDER
from config.schemas import IncidentReport
from tools.news_fetcher import NewsFetcher
from tools.usgs_fetcher import USGSFetcher
from tools.nws_fetcher import NWSFetcher
from tools.deduplication import deduplicate

logger = logging.getLogger(__name__)


class SourceAggregator:
    """
    Polls all data sources and returns a deduplicated + correlated,
    severity-sorted list of IncidentReport objects. Reports of the same
    underlying event from different sources (e.g. a USGS quake and a news
    article about it) are merged via tools/deduplication.py rather than
    creating separate incidents.

    Usage:
        agg = SourceAggregator()
        incidents = agg.poll()                          # All sources
        incidents = agg.poll(sources=["usgs", "nws"])   # Specific sources
    """

    def __init__(self):
        # NewsFetcher requires NEWS_API_KEY and raises if it's unset — don't
        # let that break USGS/NWS-only usage, which needs no key at all.
        try:
            self._news = NewsFetcher()
        except ValueError as e:
            logger.warning(f"NewsFetcher unavailable ({e}) — news source will be skipped")
            self._news = None
        self._usgs = USGSFetcher()
        self._nws = NWSFetcher()
        self._seen_ids: set[str] = set()

    def poll(
        self,
        sources: list[str] | None = None,
        max_per_source: int = 10,
    ) -> list[IncidentReport]:
        """
        Poll all (or specified) sources, merge, deduplicate, sort by severity.

        Args:
            sources: ["news", "usgs", "nws"] or subset. None = all.
            max_per_source: Cap per source to control LLM costs downstream.

        Returns:
            Merged list sorted by severity (CRITICAL first).
        """
        sources = sources or ["usgs", "nws"]  # "news" added after Day 8
        all_incidents: list[IncidentReport] = []

        if "usgs" in sources:
            quakes = self._usgs.fetch_recent(limit=max_per_source)
            all_incidents.extend(quakes)
            logger.info(f"USGS contributed {len(quakes)} incidents")

        if "nws" in sources:
            alerts = self._nws.fetch_alerts(limit=max_per_source)
            all_incidents.extend(alerts)
            logger.info(f"NWS contributed {len(alerts)} incidents")

        if "news" in sources:
            if self._news is None:
                logger.warning("News source requested but NewsFetcher unavailable (no API key) — skipping")
            else:
                from tools.normalizer import normalize

                news_items = self._news.fetch(page_size=max_per_source)
                for item in news_items:
                    incident = normalize(item, "newsapi")
                    if incident:
                        all_incidents.append(incident)
                logger.info(f"NewsAPI contributed {len(news_items)} incidents")

        # Fast path: drop exact-ID repeats seen on a previous poll() call
        # (e.g. the same USGS event returned again on the next poll cycle).
        first_seen = []
        for inc in all_incidents:
            if inc.id not in self._seen_ids:
                self._seen_ids.add(inc.id)
                first_seen.append(inc)

        # Real dedup/correlation: merge near-duplicate reports of the same
        # underlying event (e.g. USGS quake + a news article about it) —
        # see tools/deduplication.py.
        unique = deduplicate(first_seen)
        logger.info(
            f"SourceAggregator: {len(all_incidents)} raw -> {len(first_seen)} new -> "
            f"{len(unique)} after dedup/correlation"
        )

        # Sort: CRITICAL -> HIGH -> MEDIUM -> LOW
        unique.sort(key=lambda x: SEVERITY_ORDER.get(x.severity, 0), reverse=True)

        logger.info(f"SourceAggregator: {len(unique)} total unique incidents")
        return unique
