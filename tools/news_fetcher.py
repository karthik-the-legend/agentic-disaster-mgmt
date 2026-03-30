import hashlib
import logging
from datetime import datetime, timezone
from typing import Optional
import requests

from config.constants import NEWS_API_KEY, NEWS_API_BASE_URL, DISASTER_KEYWORDS
from config.schemas import RawNewsItem

logger = logging.getLogger(__name__)

# Severity amplifier words — doubles the relevance score
SEVERITY_AMPLIFIERS = [
    "deadly", "fatal", "catastrophic", "massive", "devastating",
    "emergency", "evacuation", "casualties", "deaths", "killed",
    "injured", "displaced", "rescue", "alert", "warning",
]


class NewsFetcher:
    """
    Fetches, scores, and deduplicates disaster news from NewsAPI.

    Usage:
        fetcher = NewsFetcher()
        items = fetcher.fetch(keywords=["flood", "earthquake"], country="in")
        print(f"Got {len(items)} relevant articles")
    """

    def __init__(self):
        self.api_key = NEWS_API_KEY
        self.base_url = NEWS_API_BASE_URL
        self._seen_hashes: set[str] = set()
        self._request_count = 0

        if not self.api_key:
            raise ValueError("NEWS_API_KEY not set in .env")

    # ───────────────────────────────────────────────────────
    # PUBLIC METHOD: fetch()
    # ───────────────────────────────────────────────────────
    def fetch(
        self,
        keywords: Optional[list[str]] = None,
        country: str = "in",
        page_size: int = 20,
        min_relevance: float = 1.0,
        language: str = "en",
    ) -> list[RawNewsItem]:
        """
        Fetch and filter disaster news articles.

        Args:
            keywords: Disaster terms to search. Defaults to all disaster types.
            country: ISO country code. "in" = India.
            page_size: Articles to request (max 100 on free tier).
            min_relevance: Minimum relevance score to include article.
            language: Article language.

        Returns:
            List of RawNewsItem sorted by relevance score (highest first).
        """
        if keywords is None:
            all_kw = []
            for kws in DISASTER_KEYWORDS.values():
                all_kw.extend(kws[:2])
            keywords = all_kw

        query = " OR ".join(keywords)
        logger.info(f"Fetching NewsAPI: q='{query[:50]}...' country={country}")

        raw_articles = self._request_api(query, country, page_size, language)
        items = []

        for article in raw_articles:
            item = self._parse_article(article)
            if item is None:
                continue

            if item.url_hash in self._seen_hashes:
                logger.debug(f"Duplicate skipped: {item.url[:60]}")
                continue

            item.relevance_score = self._score_relevance(item)

            if item.relevance_score < min_relevance:
                continue

            self._seen_hashes.add(item.url_hash)
            items.append(item)

        items.sort(key=lambda x: x.relevance_score, reverse=True)
        logger.info(f"NewsFetcher: {len(items)} relevant articles after filtering")
        return items

    # ───────────────────────────────────────────────────────
    # PRIVATE: API REQUEST
    # ───────────────────────────────────────────────────────
    def _request_api(self, query: str, country: str,
                     page_size: int, language: str) -> list[dict]:
        """Make the actual HTTP request to NewsAPI."""
        params = {
            "q":        query,
            "apiKey":   self.api_key,
            "pageSize": min(page_size, 100),
            "sortBy":   "publishedAt",
            "language": language,
        }

        try:
            resp = requests.get(
                f"{self.base_url}/everything",
                params=params,
                timeout=10
            )
            resp.raise_for_status()
            self._request_count += 1
            data = resp.json()

            if data.get("status") != "ok":
                logger.error(f"NewsAPI error: {data.get('message', 'unknown')}")
                return []

            return data.get("articles", [])

        except requests.RequestException as e:
            logger.error(f"NewsAPI request failed: {e}")
            return []

    # ───────────────────────────────────────────────────────
    # PRIVATE: PARSE ARTICLE -> RawNewsItem
    # ───────────────────────────────────────────────────────
    def _parse_article(self, article: dict) -> Optional[RawNewsItem]:
        """
        Parse a raw NewsAPI article dict into a RawNewsItem.
        Returns None if article is malformed or missing required fields.
        """
        url = article.get("url", "")
        title = article.get("title", "")

        if not url or not title or title == "[Removed]":
            return None

        try:
            pub_at = datetime.fromisoformat(
                article["publishedAt"].replace("Z", "+00:00")
            )
        except (KeyError, ValueError):
            pub_at = datetime.now(timezone.utc)

        return RawNewsItem(
            url=url,
            url_hash=hashlib.md5(url.encode()).hexdigest(),
            title=title,
            description=article.get("description"),
            content=article.get("content"),
            source_name=article.get("source", {}).get("name", "unknown"),
            published_at=pub_at,
        )

    # ───────────────────────────────────────────────────────
    # PRIVATE: RELEVANCE SCORER
    # ───────────────────────────────────────────────────────
    def _score_relevance(self, item: RawNewsItem) -> float:
        """
        Score how relevant an article is to disaster response.

        Scoring rules:
          +1.0  per disaster keyword found in text
          +1.0  title bonus if keyword in title (not just description)
          +0.5  per severity amplifier word found
        """
        text = item.full_text
        title_lower = item.title.lower()
        score = 0.0

        for kws in DISASTER_KEYWORDS.values():
            for kw in kws:
                if kw in text:
                    score += 1.0
                    if kw in title_lower:
                        score += 1.0

        for amp in SEVERITY_AMPLIFIERS:
            if amp in text:
                score += 0.5

        return round(score, 2)

    def clear_cache(self) -> None:
        """Reset the deduplication cache — use between polling cycles."""
        self._seen_hashes.clear()

    def quota_used(self) -> int:
        """Return number of API requests made this session."""
        return self._request_count