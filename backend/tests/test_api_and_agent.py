"""Integration tests for FastAPI endpoints, reporting exports, and bounded agent planner."""

from __future__ import annotations

import time

from fastapi.testclient import TestClient

from backend.app.core.config import Settings
from backend.app.database.store import FaultlineStore
from backend.app.main import create_app


def test_api_health_and_experiments(faultline_env: tuple[Settings, FaultlineStore]) -> None:
    settings, _ = faultline_env
    app = create_app(settings=settings)
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        body = health.json()
        assert body["status"] == "ok"
        assert body["ai_mode"] == "deterministic_planner"
        assert body["sandbox_reachable"] is True

        experiments = client.get("/api/experiments")
        assert experiments.status_code == 200
        names = {e["name"] for e in experiments.json()}
        assert "post_commit_response_loss" in names
        assert "pre_request_interruption" in names


def test_api_sync_and_async_run_lifecycle_and_reports(
    faultline_env: tuple[Settings, FaultlineStore],
) -> None:
    settings, _ = faultline_env
    app = create_app(settings=settings)
    with TestClient(app) as client:
        # Synchronous wait=true run against vulnerable sandbox
        res = client.post(
            "/api/runs?wait=true",
            json={"sandbox_mode": "vulnerable", "experiment": "post_commit_response_loss"},
        )
        assert res.status_code == 201
        run_data = res.json()
        run_id = run_data["run_id"]
        assert run_data["verification"]["status"] == "failed"
        assert run_data["verification"]["actual_count"] == 2

        # Retrieve events, evidence, file download, and JSON + Markdown reports
        events = client.get(f"/api/runs/{run_id}/events")
        assert events.status_code == 200
        assert len(events.json()) >= 5

        evidence = client.get(f"/api/runs/{run_id}/evidence")
        assert evidence.status_code == 200
        ev_list = evidence.json()
        png_item = next(e for e in ev_list if e["kind"] == "screenshot")
        file_resp = client.get(f"/api/runs/{run_id}/evidence/{png_item['evidence_id']}/file")
        assert file_resp.status_code == 200
        assert file_resp.headers["content-type"].startswith("image/png")

        rep_json = client.get(f"/api/runs/{run_id}/report?format=json")
        assert rep_json.status_code == 200
        assert rep_json.json()["bug_reproduced"] is True

        rep_md = client.get(f"/api/runs/{run_id}/report?format=markdown")
        assert rep_md.status_code == 200
        assert "post_commit_response_loss" in rep_md.text

        # Asynchronous background run + polling
        async_res = client.post(
            "/api/runs",
            json={"sandbox_mode": "protected", "experiment": "baseline_normal"},
        )
        assert async_res.status_code == 202
        async_id = async_res.json()["run_id"]

        deadline = time.monotonic() + 20.0
        final_run = None
        while time.monotonic() < deadline:
            poll = client.get(f"/api/runs/{async_id}").json()
            if poll["lifecycle_status"] in {"completed", "error"}:
                final_run = poll
                break
            time.sleep(0.25)

        assert final_run is not None
        assert final_run["lifecycle_status"] == "completed"
        assert final_run["verification"]["status"] == "passed"


def test_agent_deterministic_investigation_discovers_bug(
    faultline_env: tuple[Settings, FaultlineStore],
) -> None:
    settings, _ = faultline_env
    app = create_app(settings=settings)
    with TestClient(app) as client:
        tools = client.get("/api/agent/tools")
        assert tools.status_code == 200
        tool_names = {t["name"] for t in tools.json()}
        assert "inject_post_commit_response_loss" in tool_names
        assert "repeat_experiment" in tool_names

        inv = client.post(
            "/api/agent/investigate",
            json={"workflow_id": "ordering_sandbox", "sandbox_mode": "vulnerable", "max_iterations": 6},
        )
        assert inv.status_code == 200
        session = inv.json()
        assert session["execution_mode"] == "rule_based"
        assert session["planner_mode"] == "deterministic_planner"
        assert session["ai_enabled"] is False
        assert session["status"] == "completed"
        assert "rule_based" in session["summary"]
        assert "post_commit_response_loss" in session["summary"]
        called_tools = [s.get("tool_name") for s in session["steps"] if s.get("tool_name")]
        assert "repeat_experiment" in called_tools
