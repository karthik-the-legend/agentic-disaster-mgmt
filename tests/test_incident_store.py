"""Runs against a real ChromaDB. Mocks hid a crash on opening older stores."""

import sys

import chromadb
import numpy as np
import pytest

from config.schemas import IncidentReport
from tools.incident_store import IncidentStore


class _LegacyEmbedder(chromadb.EmbeddingFunction):
    def __init__(self):
        pass

    def __call__(self, input):
        return [np.ones(384, dtype=np.float32) for _ in input]

    @staticmethod
    def name():
        return "sentence_transformer"

    def get_config(self):
        return {}

    @staticmethod
    def build_from_config(config):
        return _LegacyEmbedder()


@pytest.fixture
def store(tmp_path):
    path = str(tmp_path / "chroma")
    old = chromadb.PersistentClient(path=path).get_or_create_collection(
        IncidentStore.LEGACY_NAME, embedding_function=_LegacyEmbedder(), metadata={"hnsw:space": "cosine"}
    )
    old.add(ids=["old"], documents=["flood in Assam"], metadatas=[{"disaster_type": "flood", "source": "usgs"}])
    s = IncidentStore(persist_path=path)
    s.embedding_fn = _LegacyEmbedder()  # avoids the model download
    s.model_file = tmp_path  # exists, so the store counts as ready
    return s


def test_opens_and_searches_a_store_created_by_the_old_embedder(store):
    assert store.count() == 1
    assert [r["incident_id"] for r in store.search_similar("flood")] == ["old"]


def test_an_incident_is_never_its_own_precedent(store):
    store.add_incident(IncidentReport(id="new", title="Flood", source="nws", location="Assam", disaster_type="flood"))
    assert store.count() == 2
    assert [r["incident_id"] for r in store.search_similar("flood", exclude_id="new")] == ["old"]


def test_analysis_is_not_held_up_by_a_missing_model(store, tmp_path):
    store.model_file = tmp_path / "not-downloaded.onnx"
    assert store.search_similar("flood") == []
    store.add_incident(IncidentReport(id="n", title="F", source="nws", location="Assam"))
    assert store.count() == 1


def test_saving_does_not_load_the_old_embedder(store):
    """It pulled in torch on the first save, which stalled an analysis for minutes."""
    store.add_incident(IncidentReport(id="new", title="Flood", source="nws", location="Assam"))
    assert "sentence_transformers" not in sys.modules


def test_sample_incidents_and_other_hazards_can_be_left_out(store):
    for id_, source, kind in [("s", "mock", "flood"), ("f", "nws", "fire"), ("r", "nws", "flood")]:
        store.add_incident(IncidentReport(id=id_, title="T", source=source, location="Assam", disaster_type=kind))
    found = store.search_similar("flood", disaster_type="flood", include_samples=False)
    assert {r["incident_id"] for r in found} == {"old", "r"}
