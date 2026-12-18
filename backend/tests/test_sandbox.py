"""Tests for the dual-mode SQLite ordering sandbox."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from sandbox.app import create_sandbox_app
from sandbox.db import SandboxDatabase


def test_sandbox_persistence_across_restarts(tmp_path: Path) -> None:
    db_path = tmp_path / "persist.db"
    db1 = SandboxDatabase(db_path)
    order, replay = db1.create_order(
        mode="protected",
        run_id="run-persist-1",
        logical_operation_id="op-persist-1",
        item_name="Mechanical Keyboard",
        quantity=2,
        customer_note="leave at desk",
    )
    assert replay is False
    assert order["total_cents"] == 24000

    # Re-open from disk to prove SQLite persistence
    db2 = SandboxDatabase(db_path)
    rows = db2.list_orders(mode="protected", run_id="run-persist-1")
    assert len(rows) == 1
    assert rows[0]["order_id"] == order["order_id"]


def test_vulnerable_vs_protected_idempotency(tmp_path: Path) -> None:
    app = create_sandbox_app(tmp_path / "modes.db")
    client = TestClient(app)

    payload = {
        "run_id": "run-mode-compare",
        "logical_operation_id": "op-same-123",
        "item_name": "USB-C Dock",
        "quantity": 1,
        "customer_note": "retry test",
    }

    # Mode A: Vulnerable creates two separate orders on retry
    r1 = client.post("/api/vulnerable/orders", json=payload)
    r2 = client.post("/api/vulnerable/orders", json=payload)
    assert r1.status_code == 201
    assert r2.status_code == 201
    assert r1.json()["order"]["order_id"] != r2.json()["order"]["order_id"]
    vuln_oracle = client.get(
        "/api/oracle/runs/run-mode-compare/operations/op-same-123",
        params={"mode": "vulnerable"},
    ).json()
    assert vuln_oracle["committed_count"] == 2

    # Mode B: Protected replays the exact original order on retry
    p1 = client.post("/api/protected/orders", json=payload)
    p2 = client.post("/api/protected/orders", json=payload)
    assert p1.status_code == 201
    assert p1.json()["idempotent_replay"] is False
    assert p2.status_code == 200
    assert p2.json()["idempotent_replay"] is True
    assert p1.json()["order"]["order_id"] == p2.json()["order"]["order_id"]
    prot_oracle = client.get(
        "/api/oracle/runs/run-mode-compare/operations/op-same-123",
        params={"mode": "protected"},
    ).json()
    assert prot_oracle["committed_count"] == 1


def test_protected_concurrent_requests_produce_one_order(sandbox_server: dict[str, str]) -> None:
    base_url = sandbox_server["base_url"]
    payload = {
        "run_id": "run-concurrent-1",
        "logical_operation_id": "op-concurrent-1",
        "item_name": "NVMe SSD 1TB",
        "quantity": 3,
        "customer_note": "concurrent",
    }

    def _send() -> int:
        r = httpx.post(f"{base_url}/api/protected/orders", json=payload, timeout=5.0)
        return r.status_code

    with ThreadPoolExecutor(max_workers=6) as pool:
        statuses = list(pool.map(lambda _: _send(), range(6)))

    assert statuses.count(201) == 1
    assert statuses.count(200) == 5

    oracle = httpx.get(
        f"{base_url}/api/oracle/runs/run-concurrent-1/operations/op-concurrent-1",
        params={"mode": "protected"},
        timeout=5.0,
    ).json()
    assert oracle["committed_count"] == 1


def test_sandbox_input_validation(tmp_path: Path) -> None:
    app = create_sandbox_app(tmp_path / "validation.db")
    client = TestClient(app)

    bad_item = client.post(
        "/api/protected/orders",
        json={
            "run_id": "run-val",
            "logical_operation_id": "op-val",
            "item_name": "Nonexistent Item",
            "quantity": 1,
        },
    )
    assert bad_item.status_code == 422

    bad_qty = client.post(
        "/api/protected/orders",
        json={
            "run_id": "run-val",
            "logical_operation_id": "op-val",
            "item_name": "USB-C Dock",
            "quantity": 0,
        },
    )
    assert bad_qty.status_code == 422
