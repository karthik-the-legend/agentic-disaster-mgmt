"""
agents/contracts.py — formal input/output contracts for each agent.

BaseAgent's abstract interface (`run(input_data: dict) -> dict`) is a
loose, generic dispatch signature kept for LangChain-style tool-calling
compatibility (see agents/react_coordinator.py) — it is NOT what the main
CoordinatorAgent pipeline actually uses. The pipeline calls each agent's
specific typed method directly (ClassifierAgent.classify(), etc.), and
those already take/return Pydantic models, which validate their own
shape. This module doesn't change that behavior; it makes the contract
each agent actually honors explicit, centralized, and checkable by a
type checker — matching it against the pipeline call sites in
agents/coordinator.py is a legitimate way to audit for drift.

Contracts (mirrors the target architecture's agent list):

  SummarizerAgent
    Input:  IncidentReport
    Output: SummaryResult | None

  ClassifierAgent
    Input:  IncidentReport, plugin: DisasterPlugin | None
    Output: ClassificationResult | None

  AllocatorAgent
    Input:  IncidentReport, SummaryResult | None, ClassificationResult | None,
            weather_context: str, plugin: DisasterPlugin | None
    Output: dict with keys resources: list[ResourceRecommendation],
            affected_radius_km: float, rag_confidence: ConfidenceLevel,
            rag_citations: list[RAGCitation]
            (kept as a dict, not a dedicated model, for Phase 6 — see
            KNOWN_ISSUES.md; the individual values inside it are already
            strictly typed Pydantic models)

  AlertGeneratorAgent
    Input:  IncidentReport, SummaryResult | None, ClassificationResult | None,
            resources: list[ResourceRecommendation],
            effective_severity: Severity | None
    Output: dict with keys alert_sms, alert_social, alert_official: str

  CoordinatorAgent
    Input:  IncidentReport
    Output: AlertPackage | None
"""

from typing import Protocol, runtime_checkable

from config.schemas import (
    AlertPackage,
    ClassificationResult,
    IncidentReport,
    ResourceRecommendation,
    SummaryResult,
)


@runtime_checkable
class SummarizerContract(Protocol):
    def summarize(self, incident: IncidentReport) -> SummaryResult | None: ...
    async def summarize_async(self, incident: IncidentReport) -> SummaryResult | None: ...


@runtime_checkable
class ClassifierContract(Protocol):
    def classify(self, incident: IncidentReport, plugin=None) -> ClassificationResult | None: ...
    async def classify_async(
        self, incident: IncidentReport, plugin=None
    ) -> ClassificationResult | None: ...


@runtime_checkable
class AllocatorContract(Protocol):
    def allocate(
        self,
        incident: IncidentReport,
        summary: SummaryResult | None,
        classification: ClassificationResult | None,
        weather_context: str = "Not available",
        plugin=None,
    ) -> dict: ...


@runtime_checkable
class AlertGeneratorContract(Protocol):
    def generate(
        self,
        incident: IncidentReport,
        summary: SummaryResult | None = None,
        classification: ClassificationResult | None = None,
        resources: list[ResourceRecommendation] | None = None,
        effective_severity=None,
    ) -> dict: ...


@runtime_checkable
class CoordinatorContract(Protocol):
    async def process_incident(self, incident: IncidentReport) -> AlertPackage | None: ...
