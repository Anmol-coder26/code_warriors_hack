"""Unit tests for independent invariant verifier, persistence, security hygiene, and tool registry."""

from __future__ import annotations

from pathlib import Path

import pytest

from backend.app.agent.registry import AllowlistedToolRegistry
from backend.app.core.config import Settings, is_loopback_url
from backend.app.database.store import FaultlineStore, sanitize_headers, utc_now_iso
from backend.app.engine.experiments.runner import RunManager
from backend.app.engine.verification.verifier import OracleSnapshot, evaluate_experiment_invariant
from backend.app.models.domain import RunRecord


def test_loopback_url_validation() -> None:
    assert is_loopback_url("http://127.0.0.1:8001/vulnerable") is True
    assert is_loopback_url("http://localhost:8001/protected") is True
    assert is_loopback_url("https://example.com/checkout") is False
    assert is_loopback_url("http://169.254.169.254/latest/meta-data") is False
    assert is_loopback_url("file:///etc/passwd") is False


def test_header_sanitization_strips_secrets() -> None:
    cleaned = sanitize_headers(
        {
            "Content-Type": "application/json",
            "Authorization": "Bearer super-secret-token",
            "Cookie": "session=abc123",
            "X-Api-Key": "AIzaSecret",
        }
    )
    assert cleaned["Content-Type"] == "application/json"
    assert cleaned["Authorization"] == "[REDACTED]"
    assert cleaned["Cookie"] == "[REDACTED]"
    assert cleaned["X-Api-Key"] == "[REDACTED]"


def test_verifier_post_commit_inconclusive_when_no_pre_fault_commit() -> None:
    snap_zero = OracleSnapshot(
        mode="vulnerable",
        run_id="run-1",
        logical_operation_id="op-1",
        committed_count=0,
        orders=[],
    )
    res = evaluate_experiment_invariant(
        run_id="run-1",
        experiment="post_commit_response_loss",
        final_snapshot=snap_zero,
        mid_fault_snapshot=snap_zero,
        fault_injected=True,
        browser_observed_error=True,
        retry_attempted=True,
        evidence_ids=["ev-1"],
        duration_ms=250,
    )
    assert res.status == "inconclusive"
    assert res.preconditions_met is False


def test_verifier_post_commit_pass_and_fail() -> None:
    mid_one = OracleSnapshot(
        mode="vulnerable",
        run_id="run-v",
        logical_operation_id="op-v",
        committed_count=1,
        orders=[{"order_id": "ORD-1"}],
    )
    final_two = OracleSnapshot(
        mode="vulnerable",
        run_id="run-v",
        logical_operation_id="op-v",
        committed_count=2,
        orders=[{"order_id": "ORD-1"}, {"order_id": "ORD-2"}],
    )
    fail_res = evaluate_experiment_invariant(
        run_id="run-v",
        experiment="post_commit_response_loss",
        final_snapshot=final_two,
        mid_fault_snapshot=mid_one,
        fault_injected=True,
        browser_observed_error=True,
        retry_attempted=True,
        evidence_ids=["ev-1"],
        duration_ms=300,
    )
    assert fail_res.status == "failed"
    assert fail_res.actual_count == 2
    assert fail_res.preconditions_met is True

    pass_res = evaluate_experiment_invariant(
        run_id="run-p",
        experiment="post_commit_response_loss",
        final_snapshot=mid_one,
        mid_fault_snapshot=mid_one,
        fault_injected=True,
        browser_observed_error=True,
        retry_attempted=True,
        evidence_ids=["ev-2"],
        duration_ms=300,
    )
    assert pass_res.status == "passed"
    assert pass_res.actual_count == 1


def test_store_run_persistence_and_path_safety(tmp_path: Path) -> None:
    db_path = tmp_path / "store.db"
    art_dir = tmp_path / "artifacts"
    store1 = FaultlineStore(db_path=db_path, artifacts_dir=art_dir)
    run = RunRecord(
        run_id="run-persist-abc",
        sandbox_mode="vulnerable",
        experiment="baseline_normal",
        target_url="http://127.0.0.1:8001/vulnerable",
        created_at=utc_now_iso(),
    )
    store1.create_run(run)

    # Restart store instance
    store2 = FaultlineStore(db_path=db_path, artifacts_dir=art_dir)
    loaded = store2.get_run("run-persist-abc")
    assert loaded is not None
    assert loaded.run_id == "run-persist-abc"

    with pytest.raises(ValueError):
        store2.run_artifacts_dir("../escape")


@pytest.mark.asyncio
async def test_agent_registry_rejects_unlisted_tool(tmp_path: Path) -> None:
    settings = Settings(
        faultline_db_path=tmp_path / "f.db",
        faultline_artifacts_dir=tmp_path / "art",
        sandbox_base_url="http://127.0.0.1:8001",
    )
    store = FaultlineStore(settings.faultline_db_path, settings.faultline_artifacts_dir)
    rm = RunManager(settings=settings, store=store)
    registry = AllowlistedToolRegistry(settings=settings, store=store, run_manager=rm)

    with pytest.raises(ValueError, match="allowlist"):
        await registry.invoke("execute_shell", {"cmd": "whoami"})
