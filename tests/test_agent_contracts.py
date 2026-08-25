"""
Regression check for agents/contracts.py: if an agent's method is ever
renamed or removed, this fails loudly instead of only surfacing as a
runtime AttributeError deep in coordinator.py during a live pipeline run.
"""

from unittest.mock import patch

from agents.contracts import (
    AllocatorContract,
    AlertGeneratorContract,
    ClassifierContract,
    CoordinatorContract,
    SummarizerContract,
)


class TestAgentContracts:
    @patch("agents.base.Groq")
    @patch("agents.base.AsyncGroq")
    def test_summarizer_satisfies_contract(self, _async, _sync):
        from agents.summarizer import SummarizerAgent

        assert isinstance(SummarizerAgent(), SummarizerContract)

    @patch("agents.base.Groq")
    @patch("agents.base.AsyncGroq")
    def test_classifier_satisfies_contract(self, _async, _sync):
        from agents.classifier import ClassifierAgent

        assert isinstance(ClassifierAgent(), ClassifierContract)

    @patch("agents.allocator.IncidentStore")
    @patch("agents.base.Groq")
    @patch("agents.base.AsyncGroq")
    def test_allocator_satisfies_contract(self, _async, _sync, _store):
        from agents.allocator import AllocatorAgent

        assert isinstance(AllocatorAgent(), AllocatorContract)

    @patch("agents.base.Groq")
    @patch("agents.base.AsyncGroq")
    def test_alert_generator_satisfies_contract(self, _async, _sync):
        from agents.alert_generator import AlertGeneratorAgent

        assert isinstance(AlertGeneratorAgent(), AlertGeneratorContract)

    @patch("agents.coordinator.IncidentStore")
    @patch("agents.allocator.IncidentStore")
    @patch("agents.base.Groq")
    @patch("agents.base.AsyncGroq")
    def test_coordinator_satisfies_contract(self, _async, _sync, _alloc_store, _coord_store):
        from agents.coordinator import CoordinatorAgent

        assert isinstance(CoordinatorAgent(), CoordinatorContract)
