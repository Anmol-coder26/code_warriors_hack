"""Requirement-to-Invariant Intelligence: maps real Jira issue context to registered FAULTLINE workflows."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any, Literal

from pydantic import BaseModel, Field

from backend.app.core.config import Settings
from backend.app.models.domain import ExperimentName, SandboxMode
from backend.app.workflows.registry import WorkflowRegistry
from backend.app.workflows.schema import WorkflowConfig


class LinkedIssueRef(BaseModel):
    key: str
    summary: str = ""
    relationship: str = ""
    status: str = ""


class JiraIssueContextInput(BaseModel):
    """Normalized Jira issue context extracted via Jira REST API v3."""

    issue_key: str = Field(..., min_length=2, max_length=64)
    summary: str = Field(..., min_length=1, max_length=400)
    description: str = Field(default="", max_length=12000)
    acceptance_criteria: str = Field(default="", max_length=8000)
    labels: list[str] = Field(default_factory=list)
    issue_type: str = Field(default="Story", max_length=80)
    project_key: str = Field(default="", max_length=40)
    project_name: str = Field(default="", max_length=120)
    linked_issues: list[LinkedIssueRef] = Field(default_factory=list)
    preferred_mode: SandboxMode = "vulnerable"


class ExtractedRequirement(BaseModel):
    text: str
    source_field: Literal["acceptance_criteria", "description", "summary"]
    source_label: str


class RequirementMappingResult(BaseModel):
    supported: bool
    status_message: str
    issue_key: str
    extracted_requirements: list[ExtractedRequirement]
    proposed_invariant_id: str | None = None
    proposed_invariant_description: str | None = None
    recommended_workflow_id: str | None = None
    recommended_workflow_name: str | None = None
    recommended_experiment: ExperimentName | None = None
    recommended_sandbox_mode: SandboxMode = "vulnerable"
    recommended_inputs: dict[str, str | int] = Field(default_factory=dict)
    rationale: str
    mapping_mode: Literal["gemini_structured", "deterministic_rule_mapper"]
    available_workflows: list[str] = Field(default_factory=list)


_AC_SECTION_RE = re.compile(
    r"(?:acceptance\s*criteria|requirements?|expected\s*behavio[u]?r|ac)\s*[:\-]\s*(.+?)(?=\n\s*\n|\Z)",
    re.IGNORECASE | re.DOTALL,
)
_BULLET_LINE_RE = re.compile(r"^\s*(?:[-*•+]|\d+[.)])\s*(.+)$")

_WORKFLOW_DOMAIN_SYNONYMS: dict[str, tuple[str, ...]] = {
    "ordering_sandbox": (
        "order",
        "ordering",
        "checkout",
        "purchase",
        "cart",
        "payment",
        "transaction",
        "invoice",
        "mechanical keyboard",
    ),
    "reservation_sandbox": (
        "reserv",
        "book",
        "booking",
        "seat",
        "seats",
        "slot",
        "capacity",
        "allocat",
        "gpu cluster",
        "quota",
    ),
}

_FAULT_RULES: list[tuple[ExperimentName, tuple[str, ...], str]] = [
    (
        "post_commit_response_loss",
        (
            "response loss",
            "lost response",
            "timeout",
            "ambiguous",
            "retry",
            "retries",
            "retried",
            "idempoten",
            "duplicate",
            "twice",
            "disconnect",
            "drop",
            "network failure",
            "resubmit",
        ),
        "Tests whether a server commit whose HTTP response is lost before reaching the browser triggers duplicate mutations on retry.",
    ),
    (
        "repeated_submission",
        ("double click", "double-click", "double submit", "accidental submit", "spam", "multi click"),
        "Tests whether rapid repeated client submissions create duplicate committed records.",
    ),
    (
        "refresh_during_operation",
        ("refresh", "reload", "re-render", "browser reload", "page refresh"),
        "Tests whether reloading the page mid-mutation causes lost confirmation or duplicate execution.",
    ),
    (
        "pre_request_interruption",
        ("offline", "before request", "pre-request", "abort before", "unreachable"),
        "Tests whether an aborted outbound request cleanly leaves 0 committed records before a subsequent retry succeeds once.",
    ),
    (
        "delayed_response",
        ("slow", "latency", "delay", "hang", "timeout threshold"),
        "Tests whether high server response latency breaks completion tracking or triggers premature retries.",
    ),
]


def extract_requirements(issue: JiraIssueContextInput) -> list[ExtractedRequirement]:
    """Extract requirement statements and preserve exact Jira field provenance."""
    extracted: list[ExtractedRequirement] = []
    seen: set[str] = set()

    def _add(text: str, source_field: Literal["acceptance_criteria", "description", "summary"], label: str) -> None:
        clean = re.sub(r"\s+", " ", text).strip(" \t\r\n-*•")
        if len(clean) < 10:
            return
        lower = clean.lower()
        if lower in seen:
            return
        seen.add(lower)
        extracted.append(
            ExtractedRequirement(text=clean, source_field=source_field, source_label=label)
        )

    if issue.acceptance_criteria.strip():
        for raw_line in issue.acceptance_criteria.splitlines():
            m = _BULLET_LINE_RE.match(raw_line)
            _add(m.group(1) if m else raw_line, "acceptance_criteria", "Acceptance Criteria field")

    if issue.description.strip():
        for match in _AC_SECTION_RE.finditer(issue.description):
            for raw_line in match.group(1).splitlines():
                m = _BULLET_LINE_RE.match(raw_line)
                _add(
                    m.group(1) if m else raw_line,
                    "description",
                    "Extracted from Description (Acceptance Criteria section)",
                )
        for raw_line in issue.description.splitlines():
            m = _BULLET_LINE_RE.match(raw_line)
            if m:
                _add(m.group(1), "description", "Extracted from Description bullet list")
        if not any(r.source_field == "description" for r in extracted):
            for sentence in re.split(r"(?<=[.!?])\s+", issue.description.strip()):
                _add(sentence, "description", "Extracted from Description text")

    _add(issue.summary, "summary", "Issue Summary")
    return extracted[:8]


def _score_workflow(wf: WorkflowConfig, corpus: str, labels_lower: set[str]) -> int:
    score = 0
    if wf.workflow_id.lower() in corpus or wf.workflow_id.lower() in labels_lower:
        score += 10
    tokens = set(
        re.findall(
            r"[a-z]{4,}",
            f"{wf.workflow_id} {wf.name} {wf.description} "
            + " ".join(inv.description for inv in wf.business_invariants),
        )
    )
    stop_tokens = {
        "must",
        "most",
        "with",
        "from",
        "that",
        "this",
        "into",
        "mode",
        "local",
        "test",
        "sandbox",
        "fixture",
        "controlled",
        "reference",
        "once",
        "one",
        "record",
        "logical",
        "operation",
        "commit",
        "sqlite",
        "persistence",
        "verification",
        "workflow",
    }
    for tok in tokens - stop_tokens:
        if tok in corpus:
            score += 2
    for syn in _WORKFLOW_DOMAIN_SYNONYMS.get(wf.workflow_id, ()):
        if syn in corpus:
            score += 3
    return score


def _select_fault_strategy(wf: WorkflowConfig, corpus: str) -> tuple[ExperimentName, str]:
    for experiment, keywords, rationale in _FAULT_RULES:
        if experiment in wf.supported_faults and any(kw in corpus for kw in keywords):
            return experiment, rationale
    if "post_commit_response_loss" in wf.supported_faults:
        return (
            "post_commit_response_loss",
            "Defaulting to FAULTLINE signature resilience check (post-commit response loss on retry).",
        )
    fallback = wf.supported_faults[0] if wf.supported_faults else "baseline_normal"
    return fallback, f"Selected workflow baseline fault strategy '{fallback}'."


def _deterministic_map(
    issue: JiraIssueContextInput,
    extracted: list[ExtractedRequirement],
    workflows: list[WorkflowConfig],
) -> RequirementMappingResult:
    corpus = " ".join(
        [
            issue.summary,
            issue.description,
            issue.acceptance_criteria,
            " ".join(issue.labels),
            " ".join(l.summary for l in issue.linked_issues),
        ]
    ).lower()
    labels_lower = {lbl.lower() for lbl in issue.labels}

    scored = sorted(
        ((_score_workflow(wf, corpus, labels_lower), wf) for wf in workflows),
        key=lambda item: item[0],
        reverse=True,
    )
    available_ids = [wf.workflow_id for wf in workflows]

    best_score, best_wf = scored[0] if scored else (0, None)
    if best_wf is None or best_score < 2 or not best_wf.business_invariants:
        return RequirementMappingResult(
            supported=False,
            status_message="No supported investigation available.",
            issue_key=issue.issue_key,
            extracted_requirements=extracted,
            recommended_sandbox_mode=issue.preferred_mode,
            rationale=(
                "None of the registered authorized FAULTLINE workflows matched the requirements extracted "
                f"from {issue.issue_key}. Registered workflows: {', '.join(available_ids) or 'none'}."
            ),
            mapping_mode="deterministic_rule_mapper",
            available_workflows=available_ids,
        )

    inv = best_wf.business_invariants[0]
    fault, fault_reason = _select_fault_strategy(best_wf, corpus)
    mode: SandboxMode = (
        issue.preferred_mode if issue.preferred_mode in best_wf.supported_modes else best_wf.supported_modes[0]
    )

    return RequirementMappingResult(
        supported=True,
        status_message="Mapped Jira requirement to registered invariant.",
        issue_key=issue.issue_key,
        extracted_requirements=extracted,
        proposed_invariant_id=inv.invariant_id,
        proposed_invariant_description=inv.description,
        recommended_workflow_id=best_wf.workflow_id,
        recommended_workflow_name=best_wf.name,
        recommended_experiment=fault,
        recommended_sandbox_mode=mode,
        recommended_inputs=dict(best_wf.default_inputs),
        rationale=(
            f"Matched requirement corpus against registered workflow '{best_wf.workflow_id}' "
            f"(score={best_score}). {fault_reason}"
        ),
        mapping_mode="deterministic_rule_mapper",
        available_workflows=available_ids,
    )


async def map_issue_to_invariant(
    *,
    issue: JiraIssueContextInput,
    registry: WorkflowRegistry,
    settings: Settings,
) -> RequirementMappingResult:
    """Map Jira issue requirements to a registered workflow invariant (Gemini if enabled, validated strictly)."""
    workflows = registry.list_workflows()
    extracted = extract_requirements(issue)
    baseline = _deterministic_map(issue, extracted, workflows)

    if not settings.ai_enabled or not workflows:
        return baseline

    try:
        from google import genai
        from google.genai import types
    except Exception:
        return baseline

    wf_catalog = [
        {
            "workflow_id": wf.workflow_id,
            "name": wf.name,
            "description": wf.description,
            "supported_faults": wf.supported_faults,
            "supported_modes": wf.supported_modes,
            "business_invariants": [
                {"invariant_id": i.invariant_id, "description": i.description}
                for i in wf.business_invariants
            ],
        }
        for wf in workflows
    ]
    prompt_payload = json.dumps(
        {
            "issue_key": issue.issue_key,
            "summary": issue.summary,
            "labels": issue.labels,
            "extracted_requirements": [r.model_dump() for r in extracted],
            "registered_workflows": wf_catalog,
        },
        indent=2,
    )
    schema = {
        "type": "object",
        "properties": {
            "supported": {"type": "boolean"},
            "workflow_id": {"type": ["string", "null"]},
            "invariant_id": {"type": ["string", "null"]},
            "experiment": {"type": ["string", "null"]},
            "rationale": {"type": "string"},
        },
        "required": ["supported", "rationale"],
    }

    def _call() -> str:
        client = genai.Client(api_key=settings.gemini_api_key.strip())
        resp = client.models.generate_content(
            model=settings.gemini_model,
            contents=prompt_payload,
            config=types.GenerateContentConfig(
                system_instruction=(
                    "Map the Jira requirement strictly to ONE registered workflow_id, invariant_id, and experiment "
                    "from registered_workflows, OR return supported=false if no workflow applies. Never invent IDs."
                ),
                response_mime_type="application/json",
                response_schema=schema,
                temperature=0.0,
            ),
        )
        return resp.text or ""

    try:
        raw = await asyncio.wait_for(asyncio.to_thread(_call), timeout=15.0)
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            return baseline
        if not parsed.get("supported"):
            return RequirementMappingResult(
                supported=False,
                status_message="No supported investigation available.",
                issue_key=issue.issue_key,
                extracted_requirements=extracted,
                recommended_sandbox_mode=issue.preferred_mode,
                rationale=str(parsed.get("rationale") or "No registered workflow applies."),
                mapping_mode="gemini_structured",
                available_workflows=[wf.workflow_id for wf in workflows],
            )
        wf_id = parsed.get("workflow_id")
        inv_id = parsed.get("invariant_id")
        exp = parsed.get("experiment")
        wf_match = next((w for w in workflows if w.workflow_id == wf_id), None)
        if wf_match is None or exp not in wf_match.supported_faults:
            return baseline
        inv_match = next((i for i in wf_match.business_invariants if i.invariant_id == inv_id), None)
        if inv_match is None:
            return baseline
        mode: SandboxMode = (
            issue.preferred_mode
            if issue.preferred_mode in wf_match.supported_modes
            else wf_match.supported_modes[0]
        )
        return RequirementMappingResult(
            supported=True,
            status_message="Mapped Jira requirement to registered invariant.",
            issue_key=issue.issue_key,
            extracted_requirements=extracted,
            proposed_invariant_id=inv_match.invariant_id,
            proposed_invariant_description=inv_match.description,
            recommended_workflow_id=wf_match.workflow_id,
            recommended_workflow_name=wf_match.name,
            recommended_experiment=exp,  # type: ignore[arg-type]
            recommended_sandbox_mode=mode,
            recommended_inputs=dict(wf_match.default_inputs),
            rationale=str(parsed.get("rationale") or baseline.rationale),
            mapping_mode="gemini_structured",
            available_workflows=[wf.workflow_id for wf in workflows],
        )
    except Exception:
        return baseline
