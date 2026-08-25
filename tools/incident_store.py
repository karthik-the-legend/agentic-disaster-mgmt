import logging
from typing import Optional

import chromadb
from chromadb.utils import embedding_functions

from config.constants import CHROMA_DB_PATH, get_source_reliability
from config.schemas import IncidentReport
from tools.rag_utils import DEFAULT_MAX_DISTANCE, filter_by_evidence_threshold, rerank_by_reliability

logger = logging.getLogger(__name__)


class IncidentStore:
    """
    ChromaDB-backed persistent store for IncidentReport objects.
    Supports semantic similarity search via local sentence-transformer embeddings.
    Uses all-MiniLM-L6-v2 — free, fast, no API key required.

    Usage:
        store = IncidentStore()
        store.add_incident(incident)
        results = store.search_similar("flood Gujarat resource allocation", n=3)
    """

    COLLECTION_NAME = "disaster_incidents"

    def __init__(self, persist_path: str = CHROMA_DB_PATH):
        self.client = chromadb.PersistentClient(path=persist_path)

        # Free local embeddings — downloads ~90MB model on first run
        # all-MiniLM-L6-v2 is fast, accurate, and widely used
        self.embedding_fn = embedding_functions.SentenceTransformerEmbeddingFunction(
            model_name="all-MiniLM-L6-v2"
        )

        # Get or create the collection
        self.collection = self.client.get_or_create_collection(
            name=self.COLLECTION_NAME,
            embedding_function=self.embedding_fn,
            metadata={"hnsw:space": "cosine"},
        )
        logger.info(f"IncidentStore ready. {self.count()} incidents stored.")

    # ───────────────────────────────────────────────────────
    # ADD
    # ───────────────────────────────────────────────────────
    def add_incident(self, incident: IncidentReport) -> None:
        """
        Add or update an incident in the vector store.
        The embedding is generated from a rich text document of the incident.
        """
        doc = self._incident_to_document(incident)
        metadata = self._incident_to_metadata(incident)

        self.collection.upsert(
            ids=[incident.id],
            documents=[doc],
            metadatas=[metadata],
        )
        logger.debug(f"Stored incident: {incident.id} ({incident.disaster_type})")

    def add_batch(self, incidents: list[IncidentReport]) -> int:
        """Add multiple incidents efficiently in one batch call."""
        ids = [i.id for i in incidents]
        docs = [self._incident_to_document(i) for i in incidents]
        metas = [self._incident_to_metadata(i) for i in incidents]

        self.collection.upsert(ids=ids, documents=docs, metadatas=metas)
        logger.info(f"Batch stored {len(incidents)} incidents")
        return len(incidents)

    # ───────────────────────────────────────────────────────
    # SEARCH
    # ───────────────────────────────────────────────────────
    def search_similar(
        self,
        query: str,
        n_results: int = 5,
        disaster_type: Optional[str] = None,
        max_distance: float = DEFAULT_MAX_DISTANCE,
    ) -> list[dict]:
        """
        Semantic similarity search over stored incidents.

        Args:
            query: Natural language query, e.g. "flood resource allocation"
            n_results: Number of similar incidents to consider before
                       filtering/reranking (the final list may be shorter).
            disaster_type: Optional filter by disaster type.
            max_distance: Evidence threshold — matches weaker (more
                dissimilar) than this are dropped entirely rather than
                handed to the LLM as if they were relevant precedent.
                See tools/rag_utils.py.

        Returns:
            List of dicts with 'incident_id', 'document', 'metadata',
            'distance' — filtered by evidence threshold and reranked to
            mildly prefer more reliable sources among close matches.
            Distance: 0.0 = identical, 1.0 = completely different.
        """
        where = {}
        if disaster_type:
            where = {"disaster_type": {"$eq": disaster_type}}

        query_params = {
            "query_texts": [query],
            "n_results": min(n_results, max(self.count(), 1)),
            "include": ["documents", "metadatas", "distances"],
        }
        if where:
            query_params["where"] = where

        try:
            results = self.collection.query(**query_params)
        except Exception as e:
            logger.error(f"ChromaDB search failed: {e}")
            return []

        output = []
        for i, doc_id in enumerate(results["ids"][0]):
            output.append(
                {
                    "incident_id": doc_id,
                    "document": results["documents"][0][i],
                    "metadata": results["metadatas"][0][i],
                    "distance": round(results["distances"][0][i], 4),
                }
            )

        filtered = filter_by_evidence_threshold(output, max_distance)
        return rerank_by_reliability(filtered)

    # ───────────────────────────────────────────────────────
    # GET BY ID
    # ───────────────────────────────────────────────────────
    def get_by_id(self, incident_id: str) -> Optional[dict]:
        """Retrieve a specific incident by its ID."""
        try:
            result = self.collection.get(ids=[incident_id], include=["documents", "metadatas"])
            if not result["ids"]:
                return None
            return {
                "incident_id": result["ids"][0],
                "document": result["documents"][0],
                "metadata": result["metadatas"][0],
            }
        except Exception as e:
            logger.error(f"ChromaDB get_by_id failed: {e}")
            return None

    def count(self) -> int:
        """Return total number of incidents in the store."""
        return self.collection.count()

    # ───────────────────────────────────────────────────────
    # PRIVATE: DOCUMENT + METADATA BUILDERS
    # ───────────────────────────────────────────────────────
    def _incident_to_document(self, incident: IncidentReport) -> str:
        """
        Build a rich text document for embedding.
        More context = better semantic search.
        """
        parts = [
            f"DISASTER TYPE: {incident.disaster_type}",
            f"LOCATION: {incident.location}",
            f"SEVERITY: {incident.severity}",
            f"TITLE: {incident.title}",
        ]
        if incident.raw_text:
            parts.append(f"DESCRIPTION: {incident.raw_text[:500]}")

        return " | ".join(parts)

    def _incident_to_metadata(self, incident: IncidentReport) -> dict:
        """
        Build ChromaDB metadata dict (must be flat str/int/float/bool values).
        Metadata enables filtered queries: "only show flood incidents" and,
        via source_tier/source_reliability, lets retrieval rerank and
        citation-building reflect how trustworthy each precedent's origin is.
        """
        tier, reliability = get_source_reliability(incident.source)
        return {
            "disaster_type": str(incident.disaster_type),
            "severity": str(incident.severity),
            "location": incident.location,
            "source": incident.source,
            "source_tier": str(tier.value if hasattr(tier, "value") else tier),
            "source_reliability": reliability,
            "status": str(incident.status),
            "human_verified": bool(incident.human_verified),
            "lat": incident.lat or 0.0,
            "lon": incident.lon or 0.0,
            "timestamp": incident.timestamp.isoformat(),
        }
