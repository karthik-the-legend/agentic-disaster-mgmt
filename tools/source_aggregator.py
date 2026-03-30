import logging
from config.constants import SEVERITY_ORDER
from config.schemas import IncidentReport
from tools.news_fetcher import NewsFetcher
from tools.usgs_fetcher import USGSFetcher
from tools.nws_fetcher import NWSFetcher

logger = logging.getLogger(__name__)


class SourceAggregator:
    """
    Polls all data sources and returns a merged, deduplicated,
    severity-sorted list of IncidentReport objects.

    Usage:
        agg = SourceAggregator()
        incidents = agg.poll()                          # All sources
        incidents = agg.poll(sources=["usgs", "nws"])   # Specific sources

    Note: "news" source requires the normalizer (tools/normalizer.py) from Day 8.
    Use sources=["usgs", "nws"] until Day 8 is complete.
    """

    def __init__(self):
        self._news     = NewsFetcher()
        self._usgs     = USGSFetcher()
        self._nws      = NWSFetcher()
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
            # Requires tools/normalizer.py from Day 8
            try:
                from tools.normalizer import normalize
                news_items = self._news.fetch(page_size=max_per_source)
                for item in news_items:
                    incident = normalize(item, "newsapi")
                    if incident:
                        all_incidents.append(incident)
                logger.info(f"NewsAPI contributed {len(news_items)} incidents")
            except ImportError:
                logger.warning("Normalizer not yet available — skipping news source (complete Day 8 first)")

        # Deduplicate by incident ID
        unique = []
        for inc in all_incidents:
            if inc.id not in self._seen_ids:
                self._seen_ids.add(inc.id)
                unique.append(inc)

        # Sort: CRITICAL -> HIGH -> MEDIUM -> LOW
        unique.sort(
            key=lambda x: SEVERITY_ORDER.get(x.severity, 0),
            reverse=True
        )

        logger.info(f"SourceAggregator: {len(unique)} total unique incidents")
        return unique