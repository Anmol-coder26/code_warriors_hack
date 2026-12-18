"""Bounded investigation agent with Gemini structured-output provider and honest deterministic planner."""

from __future__ import annotations

import json
import time
import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field

from backend.app.agent.registry import AllowlistedToolRegistry
from backend.app.core.config import Settings
from backend.app.database.store import FaultlineStore, utc_now_iso
from backend.app.models.domain import SandboxMode


class AgentDecision(BaseModel):
    """Structured decision schema returned by Gemini or deterministic planner."""

    action: Literal["call_tool", "finish"]
    tool_name: str | None = None
    tool_args: dict[str, Any] = Field(default_factory=dict)
    rationale: str
    final_summary: str | None = None


class GeminiPlannerProvider:
    """Google Gemini structured-output decision provider (requires GEMINI_API_KEY)."""

    def __init__(self, *, api_key: str, model: str) -> None:
        self.api_key = api_key
        self.model = model

    def next_decision(
        self,
        *,
        sandbox_mode: SandboxMode,
        tool_specs: list[dict[str, Any]],
        history: list[dict[str, Any]],
        remaining_iterations: int,
    ) -> AgentDecision:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=self.api_key)
        system_prompt = (
            "You are FAULTLINE's bounded resilience testing agent. "
            "Investigate whether the local sandbox preserves business invariants under fault conditions. "
            "You may ONLY pick tools from the allowlisted tool_specs, or set action='finish' when sufficient "
            "verified evidence has been collected. You can NEVER override deterministic verification results."
        )
        user_payload = json.dumps(
            {
                "target_sandbox_mode": sandbox_mode,
                "remaining_iterations": remaining_iterations,
                "allowlisted_tools": tool_specs,
                "observations_so_far": history,
            },
            indent=2,
        )
        response = client.models.generate_content(
            model=self.model,
            contents=user_payload,
            config=types.GenerateContentConfig(
                system_instruction=system_prompt,
                response_mime_type="application/json",
                response_schema=AgentDecision,
                temperature=0.1,
            ),
        )
        return AgentDecision.model_validate_json(response.text)


class DeterministicExperimentPlanner:
    """Honest rule-based planner used when GEMINI_API_KEY is not configured."""

    def next_decision(
        self,
        *,
        sandbox_mode: SandboxMode,
        history: list[dict[str, Any]],
    ) -> AgentDecision:
        executed_tools = [step.get("tool_name") for step in history]
        if "inspect_workflow" not in executed_tools:
            return AgentDecision(
                action="call_tool",
                tool_name="inspect_workflow",
                tool_args={},
                rationale="Deterministic step 1: verify sandbox health and inspect available strategies.",
            )
        if "run_baseline" not in executed_tools:
            return AgentDecision(
                action="call_tool",
                tool_name="run_baseline",
                tool_args={"sandbox_mode": sandbox_mode},
                rationale="Deterministic step 2: establish normal baseline order submission behaviour.",
            )
        if "inject_post_commit_response_loss" not in executed_tools:
            return AgentDecision(
                action="call_tool",
                tool_name="inject_post_commit_response_loss",
                tool_args={"sandbox_mode": sandbox_mode},
                rationale="Deterministic step 3: test signature post-commit response-loss invariant.",
            )
        if "inject_pre_request_failure" not in executed_tools:
            return AgentDecision(
                action="call_tool",
                tool_name="inject_pre_request_failure",
                tool_args={"sandbox_mode": sandbox_mode},
                rationale="Deterministic step 4: verify pre-request network abort leaves zero committed orders.",
            )
        if "test_duplicate_submission" not in executed_tools:
            return AgentDecision(
                action="call_tool",
                tool_name="test_duplicate_submission",
                tool_args={"sandbox_mode": sandbox_mode},
                rationale="Deterministic step 5: verify rapid duplicate submission handling.",
            )

        # Build honest grounded summary from actual verified tool outputs
        failed_experiments: list[str] = []
        passed_experiments: list[str] = []
        run_ids: list[str] = []
        for step in history:
            res = step.get("result") or {}
            ver = res.get("verification")
            if isinstance(ver, dict):
                run_ids.append(res.get("run_id", ""))
                st = ver.get("status")
                exp = res.get("experiment", "")
                if st == "failed":
                    failed_experiments.append(f"{exp} (actual_count={ver.get('actual_count')})")
                elif st == "passed":
                    passed_experiments.append(f"{exp} (actual_count={ver.get('actual_count')})")

        summary = (
            f"[Deterministic Planner — No LLM active] Investigated '{sandbox_mode}' sandbox across "
            f"{len(run_ids)} executed experiments. Passed: {passed_experiments or ['none']}. "
            f"Failed (bugs reproduced): {failed_experiments or ['none']}."
        )
        return AgentDecision(
            action="finish",
            rationale="All planned deterministic resilience experiments completed within budget.",
            final_summary=summary,
        )


class InvestigationAgent:
    """Executes a bounded investigation session using Gemini or DeterministicExperimentPlanner."""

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
        sandbox_mode: SandboxMode,
        max_iterations: int | None = None,
    ) -> dict[str, Any]:
        session_id = f"agt-{uuid.uuid4().hex[:12]}"
        created_at = utc_now_iso()
        budget_iters = min(max_iterations or self.settings.agent_max_iterations, self.settings.agent_max_iterations)
        budget_secs = self.settings.agent_max_duration_seconds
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
        deterministic_planner = DeterministicExperimentPlanner()

        start_mono = time.monotonic()
        final_summary: str | None = None
        status = "completed"

        try:
            for iteration in range(1, budget_iters + 1):
                elapsed = time.monotonic() - start_mono
                if elapsed >= budget_secs:
                    final_summary = (
                        f"Stopped after reaching time budget ({budget_secs}s) with {len(steps)} executed step(s)."
                    )
                    break

                if gemini_provider is not None:
                    decision = gemini_provider.next_decision(
                        sandbox_mode=sandbox_mode,
                        tool_specs=tool_specs,
                        history=steps,
                        remaining_iterations=budget_iters - iteration + 1,
                    )
                else:
                    decision = deterministic_planner.next_decision(
                        sandbox_mode=sandbox_mode,
                        history=steps,
                    )

                if decision.action == "finish":
                    final_summary = decision.final_summary or decision.rationale
                    steps.append(
                        {
                            "iteration": iteration,
                            "action": "finish",
                            "rationale": decision.rationale,
                            "timestamp": utc_now_iso(),
                        }
                    )
                    break

                if not decision.tool_name:
                    raise ValueError("Agent decision selected call_tool without tool_name")

                result = await self.registry.invoke(decision.tool_name, decision.tool_args)
                steps.append(
                    {
                        "iteration": iteration,
                        "action": "call_tool",
                        "tool_name": decision.tool_name,
                        "tool_args": decision.tool_args,
                        "rationale": decision.rationale,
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
                final_summary = f"Completed max iteration budget ({budget_iters}) in {planner_mode} mode."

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
            "sandbox_mode": sandbox_mode,
            "planner_mode": planner_mode,
            "ai_enabled": self.settings.ai_enabled,
            "status": status,
            "created_at": created_at,
            "completed_at": completed_at,
            "steps": steps,
            "summary": final_summary,
        }
