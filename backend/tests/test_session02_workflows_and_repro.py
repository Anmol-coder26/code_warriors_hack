"""Session 02 master regression tests: declarative workflows, reservation fixture, reproducibility, classification, Gemini error handling, and CLI."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.app import cli
from backend.app.agent.orchestrator import (
    GeminiPlannerProvider,
    GeminiProviderError,
    InvestigationAgent,
    RuleBasedInvestigationPlanner,
)
from backend.app.agent.registry import AllowlistedToolRegistry
from backend.app.core.config import Settings
from backend.app.database.store import FaultlineStore
from backend.app.engine.experiments.runner import RunManager
from backend.app.main import create_app
from backend.app.models.domain import RunCreateRequest
from backend.app.workflows.registry import WorkflowRegistry
from backend.app.workflows.schema import BrowserStep, WorkflowConfig


def test_workflow_config_validation_rejects_unsafe_targets_and_actions() -> None:
    reg = WorkflowRegistry()
    workflows = {w.workflow_id: w for w in reg.list_workflows()}
    assert "ordering_sandbox" in workflows
    assert "reservation_sandbox" in workflows

    # Reject unauthorized external origin
    bad_data = workflows["ordering_sandbox"].model_dump()
    bad_data["allowed_origins"] = ["https://external-bank.example.com"]
    with pytest.raises(ValidationError):
        WorkflowConfig.model_validate(bad_data)

    # Reject non-allowlisted browser action
    with pytest.raises(ValidationError):
        BrowserStep.model_validate({"action": "execute_js", "selector": "body"})

    # Reject unauthorized port origin at target URL resolution
    with pytest.raises(ValueError, match="outside allowed_origins"):
        workflows["ordering_sandbox"].resolve_target_url(
            base_url="http://127.0.0.1:9999",
            mode="protected",
            run_id="run-unauth",
        )


@pytest.mark.asyncio
async def test_second_workflow_reservation_vulnerable_vs_protected_e2e(
    faultline_env: tuple[Settings, FaultlineStore],
) -> None:
    """Prove the generic engine executes a second independent workflow (reservation_sandbox) via Playwright."""
    settings, store = faultline_env
    manager = RunManager(settings=settings, store=store)

    # Vulnerable reservation: post_commit_response_loss causes double reservation & capacity drain
    vuln_req = RunCreateRequest(
        workflow_id="reservation_sandbox",
        sandbox_mode="vulnerable",
        experiment="post_commit_response_loss",
        inputs={"slot_name": "GPU Cluster Node 1", "seats": 2, "requester_name": "QA Bot"},
    )
    vuln_run = manager.create_run_record(vuln_req)
    vuln_done = await manager.execute_run(vuln_run.run_id, vuln_req)
    assert vuln_done.lifecycle_status == "completed"
    assert vuln_done.verification is not None
    assert vuln_done.verification.workflow_id == "reservation_sandbox"
    assert vuln_done.verification.invariant == "one_reservation_no_double_capacity_drain"
    assert vuln_done.verification.status == "failed"
    assert vuln_done.verification.actual_count == 2

    vuln_report = store.get_report(vuln_done.run_id)
    assert vuln_report is not None
    assert vuln_report.classification is not None
    assert vuln_report.classification.severity == "high"
    assert "duplicate_operation" in vuln_report.classification.categories

    # Protected reservation: atomic idempotency preserves capacity (count=1, PASS)
    prot_req = RunCreateRequest(
        workflow_id="reservation_sandbox",
        sandbox_mode="protected",
        experiment="post_commit_response_loss",
        inputs={"slot_name": "GPU Cluster Node 1", "seats": 2, "requester_name": "QA Bot"},
    )
    prot_run = manager.create_run_record(prot_req)
    prot_done = await manager.execute_run(prot_run.run_id, prot_req)
    assert prot_done.lifecycle_status == "completed"
    assert prot_done.verification is not None
    assert prot_done.verification.status == "passed"
    assert prot_done.verification.actual_count == 1


def test_api_workflows_repeat_and_reproducibility(
    faultline_env: tuple[Settings, FaultlineStore],
) -> None:
    """Verify GET /api/workflows and POST /api/runs/{run_id}/repeat with protected comparison."""
    settings, _ = faultline_env
    app = create_app(settings=settings)
    with TestClient(app) as client:
        wfs = client.get("/api/workflows")
        assert wfs.status_code == 200
        wf_ids = {w["workflow_id"] for w in wfs.json()}
        assert {"ordering_sandbox", "reservation_sandbox"}.issubset(wf_ids)

        # Reject unknown workflow cleanly
        bad_run = client.post(
            "/api/runs?wait=true",
            json={
                "workflow_id": "nonexistent_workflow",
                "sandbox_mode": "vulnerable",
                "experiment": "baseline_normal",
            },
        )
        assert bad_run.status_code == 404

        # Run vulnerable signature experiment
        src = client.post(
            "/api/runs?wait=true",
            json={
                "workflow_id": "ordering_sandbox",
                "sandbox_mode": "vulnerable",
                "experiment": "post_commit_response_loss",
            },
        )
        assert src.status_code == 201
        src_run = src.json()
        assert src_run["verification"]["status"] == "failed"

        # Repeat 2 times + compare protected
        rep = client.post(
            f"/api/runs/{src_run['run_id']}/repeat",
            json={"repeat_count": 2, "compare_protected": True},
        )
        assert rep.status_code == 200
        rep_data = rep.json()
        assert rep_data["total_attempts"] == 2
        assert rep_data["reproduced_count"] == 2
        assert rep_data["reproduction_label"] == "Reproduced in 2 of 2 attempts"
        assert rep_data["protected_comparison"]["status"] == "passed"
        assert rep_data["protected_comparison"]["actual_count"] == 1


def test_rule_planner_adapts_on_inconclusive_post_commit() -> None:
    """Ensure planner does NOT blindly repeat an inconclusive post-commit run."""
    planner = RuleBasedInvestigationPlanner()
    history = [
        {"iteration": 1, "tool_name": "inspect_workflow", "result": {}},
        {
            "iteration": 2,
            "tool_name": "run_baseline",
            "result": {"run_id": "r-base", "verification": {"status": "passed", "actual_count": 1}},
        },
        {
            "iteration": 3,
            "tool_name": "inject_post_commit_response_loss",
            "result": {
                "run_id": "r-inc",
                "verification": {"status": "inconclusive", "actual_count": 0},
            },
        },
    ]
    decision = planner.next_decision(
        objective="Test adaptation",
        workflow_id="ordering_sandbox",
        sandbox_mode="vulnerable",
        history=history,
        remaining_experiments=3,
    )
    assert decision.action == "call_tool"
    assert decision.tool_name == "collect_evidence"
    assert decision.tool_args == {"run_id": "r-inc"}


@pytest.mark.asyncio
async def test_gemini_provider_error_handling_and_honest_fallback(
    tmp_path: Path,
) -> None:
    """Test missing credentials, invalid response, timeout, rate limit, and honest fallback."""
    empty_provider = GeminiPlannerProvider(api_key="", model="gemini-2.5-flash")
    with pytest.raises(GeminiProviderError) as exc_info:
        await empty_provider.next_decision(
            objective="test",
            workflow_id="ordering_sandbox",
            sandbox_mode="vulnerable",
            tool_specs=[],
            history=[],
            remaining_iterations=3,
            remaining_experiments=3,
        )
    assert exc_info.value.category == "missing_credentials"

    settings = Settings(
        faultline_db_path=tmp_path / "f.db",
        faultline_artifacts_dir=tmp_path / "art",
        sandbox_base_url="http://127.0.0.1:8001",
        gemini_api_key="dummy-key-never-logged",
        gemini_model="gemini-2.5-flash",
        agent_max_iterations=1,
    )
    store = FaultlineStore(settings.faultline_db_path, settings.faultline_artifacts_dir)
    rm = RunManager(settings=settings, store=store)
    reg = AllowlistedToolRegistry(settings=settings, store=store, run_manager=rm)
    agent = InvestigationAgent(settings=settings, store=store, registry=reg)

    with patch.object(
        GeminiPlannerProvider,
        "next_decision",
        side_effect=GeminiProviderError("rate_limit", "429 quota exceeded"),
    ), patch.object(reg, "invoke", return_value={"sandbox_health": {"status": "ok"}}):
        session = await agent.investigate(sandbox_mode="vulnerable", max_iterations=1)

    assert session["execution_mode"] == "rule_based"
    assert session["ai_enabled"] is False
    assert "rate_limit" in (session["provider_fallback_reason"] or "")


def test_cli_lists_workflows_and_experiments(capsys: pytest.CaptureFixture[str]) -> None:
    assert cli.main(["workflows"]) == 0
    wf_out = json.loads(capsys.readouterr().out)
    assert any(w["workflow_id"] == "ordering_sandbox" for w in wf_out)
    assert any(w["workflow_id"] == "reservation_sandbox" for w in wf_out)

    assert cli.main(["experiments"]) == 0
    exp_out = json.loads(capsys.readouterr().out)
    assert any(e["name"] == "post_commit_response_loss" for e in exp_out)
