"""Bounded autonomous investigation agent: PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT."""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError

from backend.app.agent.registry import AllowlistedToolRegistry
from backend.app.core.config import Settings
from backend.app.database.store import FaultlineStore, utc_now_iso
from backend.app.models.domain import AgentExecutionMode, SandboxMode


class AgentDecision(BaseModel):
    """Structured decision schema returned by Gemini or rule-based planner."""

    action: Literal["call_tool", "finish"]
    tool_name: str | None = None
    tool_args: dict[str, Any] = Field(default_factory=dict)
    plan_step: str = Field(default="", max_length=300)
    rationale: str = Field(..., min_length=3, max_length=600)
    final_summary: str | None = None


class GeminiProviderError(Exception):
    """Structured error raised when Gemini API cannot produce a valid decision."""

    def __init__(self, category: str, message: str) -> None:
        super().__init__(message)
        self.category = category


class GeminiPlannerProvider:
    """Google Gemini structured-output decision provider with explicit error handling."""

    def __init__(self, *, api_key: str, model: str, timeout_seconds: float = 25.0) -> None:
        self.api_key = api_key.strip()
        self.model = model.strip()
        self.timeout_seconds = timeout_seconds

    async def next_decision(
        self,
        *,
        objective: str,
        workflow_id: str,
        sandbox_mode: SandboxMode,
        tool_specs: list[dict[str, Any]],
        history: list[dict[str, Any]],
        remaining_iterations: int,
        remaining_experiments: int,
    ) -> AgentDecision:
        if not self.api_key:
            raise GeminiProviderError("missing_credentials", "GEMINI_API_KEY is not configured.")
        if not self.model:
            raise GeminiProviderError("unsupported_model", "GEMINI_MODEL is empty.")

        try:
            from google import genai
            from google.genai import types
        except Exception as exc:
            raise GeminiProviderError("provider_unavailable", f"google-genai SDK unavailable: {exc}") from exc

        system_prompt = (
            "You are FAULTLINE's bounded autonomous resilience testing agent following "
            "PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT. "
            "Choose ONE allowlisted tool from allowlisted_tools with valid arguments, OR action='finish' "
            "when sufficient verified evidence has been collected. "
            "You may NEVER execute arbitrary code/URLs or override deterministic verification results. "
            "Do not blindly repeat an inconclusive operation; adapt your next step based on actual observations."
        )
        user_payload = json.dumps(
            {
                "objective": objective,
                "workflow_id": workflow_id,
                "target_sandbox_mode": sandbox_mode,
                "remaining_iterations": remaining_iterations,
                "remaining_experiments": remaining_experiments,
                "allowlisted_tools": tool_specs,
                "observations_so_far": [
                    {
                        "iteration": h.get("iteration"),
                        "tool_name": h.get("tool_name"),
                        "observation": h.get("observation"),
                        "adaptation": h.get("adaptation"),
                    }
                    for h in history
                ],
            },
            indent=2,
        )

        def _sync_call() -> str:
            client = genai.Client(api_key=self.api_key)
            resp = client.models.generate_content(
                model=self.model,
                contents=user_payload,
                config=types.GenerateContentConfig(
                    system_instruction=system_prompt,
                    response_mime_type="application/json",
                    response_schema=AgentDecision,
                    temperature=0.1,
                ),
            )
            return resp.text or ""

        try:
            raw_text = await asyncio.wait_for(
                asyncio.to_thread(_sync_call),
                timeout=self.timeout_seconds,
            )
        except asyncio.TimeoutError as exc:
            raise GeminiProviderError(
                "timeout", f"Gemini request timed out after {self.timeout_seconds}s"
            ) from exc
        except Exception as exc:
            msg = str(exc)
            lower = msg.lower()
            if "429" in lower or "rate" in lower or "quota" in lower or "resource_exhausted" in lower:
                raise GeminiProviderError("rate_limit", f"Gemini rate limit / quota exceeded: {msg}") from exc
            if "not found" in lower or "unsupported" in lower or "invalid model" in lower:
                raise GeminiProviderError("unsupported_model", f"Unsupported Gemini model '{self.model}': {msg}") from exc
            if "api_key" in lower or "401" in lower or "403" in lower or "permission" in lower:
                raise GeminiProviderError("missing_credentials", "Gemini API authentication rejected.") from exc
            raise GeminiProviderError("api_error", f"Gemini API error: {msg}") from exc

        try:
            return AgentDecision.model_validate_json(raw_text)
        except (ValidationError, ValueError) as exc:
            raise GeminiProviderError(
                "invalid_response",
                f"Gemini returned invalid structured AgentDecision: {exc}",
            ) from exc


class RuleBasedInvestigationPlanner:
    """Honest rule-based adaptive planner used when GEMINI_API_KEY is unset or unavailable."""

    def next_decision(
        self,
        *,
        objective: str,
        workflow_id: str,
        sandbox_mode: SandboxMode,
        history: list[dict[str, Any]],
        remaining_experiments: int,
    ) -> AgentDecision:
        executed_tools = [step.get("tool_name") for step in history if step.get("tool_name")]

        # 1. Inspect workflow capabilities first
        if "inspect_workflow" not in executed_tools:
            return AgentDecision(
                action="call_tool",
                tool_name="inspect_workflow",
                tool_args={"workflow_id": workflow_id},
                plan_step="Inspect workflow capabilities, supported faults, and sandbox health",
                rationale=f"PLAN step 1: inspect '{workflow_id}' before running mutations.",
            )

        # 2. Baseline verification
        if "run_baseline" not in executed_tools and remaining_experiments > 0:
            return AgentDecision(
                action="call_tool",
                tool_name="run_baseline",
                tool_args={"workflow_id": workflow_id, "sandbox_mode": sandbox_mode},
                plan_step="Execute baseline operation without fault injection",
                rationale="PLAN step 2: confirm normal workflow succeeds cleanly before injecting faults.",
            )

        # Check baseline observation -> ADAPT if baseline itself failed!
        baseline_step = next((s for s in history if s.get("tool_name") == "run_baseline"), None)
        if baseline_step:
            b_ver = (baseline_step.get("result") or {}).get("verification") or {}
            if b_ver.get("status") in {"failed", "blocked"}:
                b_run_id = (baseline_step.get("result") or {}).get("run_id")
                if b_run_id and "collect_evidence" not in executed_tools:
                    return AgentDecision(
                        action="call_tool",
                        tool_name="collect_evidence",
                        tool_args={"run_id": b_run_id},
                        plan_step="Collect evidence for unexpected baseline failure",
                        rationale="ADAPT: baseline operation failed/blocked; collecting evidence before stopping.",
                    )
                return AgentDecision(
                    action="finish",
                    plan_step="Halt fault injection due to failing baseline",
                    rationale="ADAPT: baseline failed, so fault injection results would be confounded.",
                    final_summary=(
                        f"[rule_based planner] Stopped early because baseline failed on '{workflow_id}' "
                        f"({sandbox_mode}): {b_ver.get('details')}"
                    ),
                )

        # 3. Signature post-commit response-loss experiment
        if "inject_post_commit_response_loss" not in executed_tools and remaining_experiments > 0:
            return AgentDecision(
                action="call_tool",
                tool_name="inject_post_commit_response_loss",
                tool_args={"workflow_id": workflow_id, "sandbox_mode": sandbox_mode},
                plan_step="Execute signature post_commit_response_loss experiment",
                rationale="PLAN step 3: test idempotency under post-commit HTTP response loss and retry.",
            )

        # Inspect signature outcome -> ADAPT!
        sig_step = next(
            (s for s in history if s.get("tool_name") == "inject_post_commit_response_loss"),
            None,
        )
        if sig_step:
            sig_res = sig_step.get("result") or {}
            sig_ver = sig_res.get("verification") or {}
            sig_run_id = sig_res.get("run_id")

            if sig_ver.get("status") == "failed" and sig_run_id and "repeat_experiment" not in executed_tools and remaining_experiments > 0:
                return AgentDecision(
                    action="call_tool",
                    tool_name="repeat_experiment",
                    tool_args={
                        "run_id": sig_run_id,
                        "repeat_count": 2,
                        "compare_protected": True,
                    },
                    plan_step="Repeat failing experiment to prove reproducibility & compare protected mode",
                    rationale=(
                        "ADAPT: post_commit_response_loss reproduced an invariant violation; repeating twice "
                        "and comparing against protected mode."
                    ),
                )

            if sig_ver.get("status") == "inconclusive" and sig_run_id and "collect_evidence" not in executed_tools:
                return AgentDecision(
                    action="call_tool",
                    tool_name="collect_evidence",
                    tool_args={"run_id": sig_run_id},
                    plan_step="Investigate incomplete evidence for inconclusive post-commit run",
                    rationale=(
                        "ADAPT: post_commit_response_loss was inconclusive; inspecting evidence rather than "
                        "blindly repeating the same step."
                    ),
                )

        # 4. Pre-request interruption check
        if "inject_pre_request_failure" not in executed_tools and remaining_experiments > 0:
            return AgentDecision(
                action="call_tool",
                tool_name="inject_pre_request_failure",
                tool_args={"workflow_id": workflow_id, "sandbox_mode": sandbox_mode},
                plan_step="Test pre-request interruption leaves 0 committed records before retry",
                rationale="PLAN step 4: verify pre-request network drops do not leave partial commits.",
            )

        # 5. Duplicate submission check if experiment budget remains
        if "test_duplicate_submission" not in executed_tools and remaining_experiments > 0:
            return AgentDecision(
                action="call_tool",
                tool_name="test_duplicate_submission",
                tool_args={"workflow_id": workflow_id, "sandbox_mode": sandbox_mode},
                plan_step="Test rapid duplicate submission consistency",
                rationale="PLAN step 5: verify concurrent/rapid double submission handling.",
            )

        # Generate report for most significant finding if available
        target_report_run_id = None
        for s in history:
            ver = (s.get("result") or {}).get("verification") or {}
            if ver.get("status") == "failed":
                target_report_run_id = (s.get("result") or {}).get("run_id")
                break
        if target_report_run_id and "generate_report" not in executed_tools:
            return AgentDecision(
                action="call_tool",
                tool_name="generate_report",
                tool_args={"run_id": target_report_run_id},
                plan_step="Retrieve/persist sanitized bug report for primary failure",
                rationale="VERIFY: attach final classified bug report for discovered failure.",
            )

        failed: list[str] = []
        passed: list[str] = []
        repro_notes: list[str] = []
        for step in history:
            res = step.get("result") or {}
            if step.get("tool_name") == "repeat_experiment" and res.get("reproduction_label"):
                repro_notes.append(str(res["reproduction_label"]))
            ver = res.get("verification")
            if isinstance(ver, dict):
                st = ver.get("status")
                exp = res.get("experiment", "")
                if st == "failed":
                    failed.append(f"{exp} (actual_count={ver.get('actual_count')})")
                elif st == "passed":
                    passed.append(f"{exp} (actual_count={ver.get('actual_count')})")

        summary = (
            f"[rule_based planner — No LLM active] Objective: '{objective}'. Investigated '{workflow_id}' "
            f"({sandbox_mode} mode). Passed: {passed or ['none']}. "
            f"Failed (verified violations): {failed or ['none']}."
            + (f" Reproducibility: {'; '.join(repro_notes)}." if repro_notes else "")
        )
        return AgentDecision(
            action="finish",
            plan_step="Conclude investigation from verified observations",
            rationale="All budgeted checks and adaptations completed.",
            final_summary=summary,
        )


def _build_grounded_summary(
    *,
    execution_mode: AgentExecutionMode,
    objective: str,
    workflow_id: str,
    sandbox_mode: SandboxMode,
    steps: list[dict[str, Any]],
) -> str:
    failed: list[str] = []
    passed: list[str] = []
    repro_notes: list[str] = []
    for step in steps:
        res = step.get("result") or {}
        if step.get("tool_name") == "repeat_experiment" and res.get("reproduction_label"):
            repro_notes.append(str(res["reproduction_label"]))
        ver = res.get("verification")
        if isinstance(ver, dict):
            st = ver.get("status")
            exp = res.get("experiment", "")
            if st == "failed":
                failed.append(f"{exp} (actual_count={ver.get('actual_count')})")
            elif st == "passed":
                passed.append(f"{exp} (actual_count={ver.get('actual_count')})")
    return (
        f"[{execution_mode} — Deterministic/Grounded Summary] Objective: '{objective}'. "
        f"Investigated '{workflow_id}' ({sandbox_mode} mode) across {len(steps)} steps. "
        f"Passed: {passed or ['none']}. Failed (verified violations): {failed or ['none']}."
        + (f" Reproducibility: {'; '.join(repro_notes)}." if repro_notes else "")
    )


def _summarize_observation(tool_name: str, result: dict[str, Any]) -> tuple[dict[str, Any], str]:
    if "verification" in result and isinstance(result["verification"], dict):
        ver = result["verification"]
        obs = {
            "run_id": result.get("run_id"),
            "experiment": result.get("experiment"),
            "status": ver.get("status"),
            "actual_count": ver.get("actual_count"),
            "expected_max_count": ver.get("expected_max_count"),
            "preconditions_met": ver.get("preconditions_met"),
            "failure_stage": ver.get("failure_stage"),
        }
        if ver.get("status") == "failed":
            adapt = "Violation verified by oracle; prioritize reproducibility confirmation and reporting."
        elif ver.get("status") == "inconclusive":
            adapt = "Preconditions unmet; inspect evidence or pivot strategy instead of blind retry."
        else:
            adapt = "Invariant preserved; proceed to next resilience vector within budget."
        return obs, adapt
    if tool_name == "repeat_experiment":
        obs = {
            "reproduction_label": result.get("reproduction_label"),
            "reproduced_count": result.get("reproduced_count"),
            "total_attempts": result.get("total_attempts"),
            "protected_comparison_status": (result.get("protected_comparison") or {}).get("status"),
        }
        return obs, "Reproducibility measured; continue remaining coverage or finalize report."
    return {"keys": list(result.keys())}, "Observation recorded; proceed to next planned check."


class InvestigationAgent:
    """Executes a bounded PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT investigation loop."""

    def __init__(
        self,
        *,
        settings: Settings,
        store: FaultlineStore,
        registry: AllowlistedToolRegistry,
    ) -> None:
        self.settings = settings
        self.store = store
        self.registry = registry

    async def investigate(
        self,
        *,
        workflow_id: str = "ordering_sandbox",
        sandbox_mode: SandboxMode,
        objective: str = "Verify whether target workflow preserves business invariants under fault conditions.",
        max_iterations: int | None = None,
        max_experiments: int = 5,
    ) -> dict[str, Any]:
        session_id = f"agt-{uuid.uuid4().hex[:12]}"
        created_at = utc_now_iso()
        budget_iters = min(max_iterations or self.settings.agent_max_iterations, self.settings.agent_max_iterations)
        budget_exps = max(1, min(max_experiments, 6))
        budget_secs = self.settings.agent_max_duration_seconds

        execution_mode: AgentExecutionMode = "llm_agent" if self.settings.ai_enabled else "rule_based"
        planner_mode = "gemini" if self.settings.ai_enabled else "deterministic_planner"

        steps: list[dict[str, Any]] = []
        self.store.save_agent_session(
            session_id=session_id,
            sandbox_mode=sandbox_mode,
            planner_mode=planner_mode,
            status="running",
            created_at=created_at,
            completed_at=None,
            steps=steps,
            summary=None,
        )

        tool_specs = [s.model_dump() for s in self.registry.list_specs()]
        gemini_provider = (
            GeminiPlannerProvider(
                api_key=self.settings.gemini_api_key,
                model=self.settings.gemini_model,
            )
            if self.settings.ai_enabled
            else None
        )
        rule_planner = RuleBasedInvestigationPlanner()

        start_mono = time.monotonic()
        experiments_executed = 0
        final_summary: str | None = None
        provider_fallback_reason: str | None = None
        status = "completed"

        try:
            for iteration in range(1, budget_iters + 1):
                elapsed = time.monotonic() - start_mono
                if elapsed >= budget_secs:
                    final_summary = (
                        f"Stopped after reaching time budget ({budget_secs}s) with {len(steps)} step(s)."
                    )
                    break

                remaining_exps = max(0, budget_exps - experiments_executed)
                decision: AgentDecision | None = None

                if gemini_provider is not None:
                    try:
                        decision = await gemini_provider.next_decision(
                            objective=objective,
                            workflow_id=workflow_id,
                            sandbox_mode=sandbox_mode,
                            tool_specs=tool_specs,
                            history=steps,
                            remaining_iterations=budget_iters - iteration + 1,
                            remaining_experiments=remaining_exps,
                        )
                    except GeminiProviderError as g_err:
                        # Honest fallback to rule-based planner if Gemini fails/rate-limits/errors
                        provider_fallback_reason = f"{g_err.category}: {g_err}"
                        execution_mode = "rule_based"
                        planner_mode = "deterministic_planner"
                        gemini_provider = None

                if decision is None:
                    decision = rule_planner.next_decision(
                        objective=objective,
                        workflow_id=workflow_id,
                        sandbox_mode=sandbox_mode,
                        history=steps,
                        remaining_experiments=remaining_exps,
                    )

                if decision.action == "finish":
                    final_summary = decision.final_summary or decision.rationale
                    steps.append(
                        {
                            "iteration": iteration,
                            "action": "finish",
                            "phase_trace": ["PLAN", "OBSERVE", "VERIFY"],
                            "plan_step": decision.plan_step,
                            "rationale": decision.rationale,
                            "timestamp": utc_now_iso(),
                        }
                    )
                    break

                if not decision.tool_name:
                    raise ValueError("Agent decision selected call_tool without tool_name")
                if self.registry.is_experiment_tool(decision.tool_name) and remaining_exps <= 0:
                    final_summary = f"Stopped after reaching max_experiments budget ({budget_exps})."
                    break

                if self.registry.is_experiment_tool(decision.tool_name):
                    experiments_executed += 1

                result = await self.registry.invoke(decision.tool_name, decision.tool_args)
                observation, adaptation = _summarize_observation(decision.tool_name, result)
                steps.append(
                    {
                        "iteration": iteration,
                        "action": "call_tool",
                        "phase_trace": ["PLAN", "EXECUTE", "OBSERVE", "VERIFY", "ADAPT"],
                        "plan_step": decision.plan_step,
                        "tool_name": decision.tool_name,
                        "tool_args": decision.tool_args,
                        "rationale": decision.rationale,
                        "observation": observation,
                        "adaptation": adaptation,
                        "result": result,
                        "timestamp": utc_now_iso(),
                    }
                )
                self.store.save_agent_session(
                    session_id=session_id,
                    sandbox_mode=sandbox_mode,
                    planner_mode=planner_mode,
                    status="running",
                    created_at=created_at,
                    completed_at=None,
                    steps=steps,
                    summary=None,
                )

            if final_summary is None:
                final_summary = _build_grounded_summary(
                    execution_mode=execution_mode,
                    objective=objective,
                    workflow_id=workflow_id,
                    sandbox_mode=sandbox_mode,
                    steps=steps,
                )

        except Exception as exc:
            status = "error"
            final_summary = f"Investigation stopped with error: {exc}"

        completed_at = utc_now_iso()
        self.store.save_agent_session(
            session_id=session_id,
            sandbox_mode=sandbox_mode,
            planner_mode=planner_mode,
            status=status,
            created_at=created_at,
            completed_at=completed_at,
            steps=steps,
            summary=final_summary,
        )
        return {
            "session_id": session_id,
            "workflow_id": workflow_id,
            "sandbox_mode": sandbox_mode,
            "execution_mode": execution_mode,
            "planner_mode": planner_mode,
            "ai_enabled": execution_mode == "llm_agent",
            "provider_fallback_reason": provider_fallback_reason,
            "experiments_executed": experiments_executed,
            "status": status,
            "created_at": created_at,
            "completed_at": completed_at,
            "steps": steps,
            "summary": final_summary,
        }
