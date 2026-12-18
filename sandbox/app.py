"""FastAPI server for the FAULTLINE dual-mode ordering sandbox."""

from __future__ import annotations

import os
import uuid
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query, Response, status
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field, field_validator

from sandbox.db import CATALOG_CENTS, SandboxDatabase, SandboxMode
from sandbox.ui import render_order_page


class OrderCreateRequest(BaseModel):
    """Validated payload for creating an order in the sandbox."""

    run_id: str = Field(..., min_length=1, max_length=128)
    logical_operation_id: str = Field(..., min_length=1, max_length=128)
    item_name: str = Field(..., min_length=1, max_length=100)
    quantity: int = Field(..., ge=1, le=50)
    customer_note: str = Field(default="", max_length=240)

    @field_validator("item_name")
    @classmethod
    def validate_item(cls, v: str) -> str:
        if v not in CATALOG_CENTS:
            raise ValueError(f"Unknown item_name '{v}'. Valid items: {list(CATALOG_CENTS.keys())}")
        return v


class OrderRecord(BaseModel):
    """Serialized SQLite order record."""

    id: int
    order_id: str
    run_id: str
    logical_operation_id: str
    item_name: str
    quantity: int
    unit_price_cents: int
    total_cents: int
    customer_note: str
    created_at: str


class OrderCreateResponse(BaseModel):
    """Response from submitting an order."""

    mode: SandboxMode
    idempotent_replay: bool
    order: OrderRecord


class OracleOperationResponse(BaseModel):
    """Read-only oracle inspection scoped to a run and logical operation."""

    mode: SandboxMode
    run_id: str
    logical_operation_id: str
    committed_count: int
    orders: list[OrderRecord]


class OracleRunOrdersResponse(BaseModel):
    """Read-only list of orders committed for a test run."""

    mode: SandboxMode
    run_id: str
    committed_count: int
    orders: list[OrderRecord]


def create_sandbox_app(db_path: str | Path | None = None) -> FastAPI:
    """Create a FastAPI sandbox instance backed by a dedicated SQLite DB."""
    resolved_db_path = Path(
        db_path or os.environ.get("SANDBOX_DB_PATH", "sandbox/data/sandbox.db")
    )
    db = SandboxDatabase(resolved_db_path)

    sandbox_app = FastAPI(
        title="FAULTLINE Controlled Ordering Sandbox",
        version="0.1.0",
        description="Dual-mode local ordering target (vulnerable vs protected idempotency).",
    )
    sandbox_app.state.db = db

    @sandbox_app.get("/api/health")
    def health() -> dict[str, str]:
        return {
            "status": "ok",
            "service": "faultline-sandbox",
            "db_path": str(resolved_db_path),
        }

    @sandbox_app.get("/", response_class=HTMLResponse)
    def root() -> str:
        default_run = f"manual-{uuid.uuid4().hex[:8]}"
        return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>FAULTLINE Sandbox</title></head>
<body style="font-family:system-ui;background:#0f172a;color:#e2e8f0;padding:32px;">
  <h1>FAULTLINE Controlled Ordering Sandbox</h1>
  <p>Select a sandbox mode for manual inspection:</p>
  <ul>
    <li><a style="color:#f87171" href="/vulnerable?run_id={default_run}">Mode A: Vulnerable (No Idempotency)</a></li>
    <li><a style="color:#4ade80" href="/protected?run_id={default_run}">Mode B: Protected (Atomic Idempotency)</a></li>
  </ul>
</body></html>"""

    @sandbox_app.get("/vulnerable", response_class=HTMLResponse)
    def vulnerable_page(run_id: str | None = Query(default=None)) -> str:
        resolved_run = run_id or f"run-{uuid.uuid4().hex[:8]}"
        return render_order_page("vulnerable", resolved_run, CATALOG_CENTS)

    @sandbox_app.get("/protected", response_class=HTMLResponse)
    def protected_page(run_id: str | None = Query(default=None)) -> str:
        resolved_run = run_id or f"run-{uuid.uuid4().hex[:8]}"
        return render_order_page("protected", resolved_run, CATALOG_CENTS)

    @sandbox_app.post("/api/{mode}/orders", response_model=OrderCreateResponse)
    def create_order(
        mode: Literal["vulnerable", "protected"],
        payload: OrderCreateRequest,
        response: Response,
    ) -> OrderCreateResponse:
        order_dict, replay = db.create_order(
            mode=mode,
            run_id=payload.run_id,
            logical_operation_id=payload.logical_operation_id,
            item_name=payload.item_name,
            quantity=payload.quantity,
            customer_note=payload.customer_note,
        )
        response.status_code = status.HTTP_200_OK if replay else status.HTTP_201_CREATED
        return OrderCreateResponse(
            mode=mode,
            idempotent_replay=replay,
            order=OrderRecord(**order_dict),
        )

    @sandbox_app.get("/api/{mode}/orders", response_model=OracleRunOrdersResponse)
    def list_orders(
        mode: Literal["vulnerable", "protected"],
        run_id: str = Query(..., min_length=1),
    ) -> OracleRunOrdersResponse:
        orders = [OrderRecord(**row) for row in db.list_orders(mode=mode, run_id=run_id)]
        return OracleRunOrdersResponse(
            mode=mode,
            run_id=run_id,
            committed_count=len(orders),
            orders=orders,
        )

    @sandbox_app.get(
        "/api/oracle/runs/{run_id}/operations/{logical_operation_id}",
        response_model=OracleOperationResponse,
    )
    def oracle_inspect_operation(
        run_id: str,
        logical_operation_id: str,
        mode: Literal["vulnerable", "protected"] = Query(...),
    ) -> OracleOperationResponse:
        if not run_id or not logical_operation_id:
            raise HTTPException(status_code=400, detail="run_id and logical_operation_id are required")
        orders = [
            OrderRecord(**row)
            for row in db.list_orders(
                mode=mode,
                run_id=run_id,
                logical_operation_id=logical_operation_id,
            )
        ]
        return OracleOperationResponse(
            mode=mode,
            run_id=run_id,
            logical_operation_id=logical_operation_id,
            committed_count=len(orders),
            orders=orders,
        )

    @sandbox_app.get(
        "/api/oracle/runs/{run_id}/orders",
        response_model=OracleRunOrdersResponse,
    )
    def oracle_inspect_run(
        run_id: str,
        mode: Literal["vulnerable", "protected"] = Query(...),
    ) -> OracleRunOrdersResponse:
        orders = [OrderRecord(**row) for row in db.list_orders(mode=mode, run_id=run_id)]
        return OracleRunOrdersResponse(
            mode=mode,
            run_id=run_id,
            committed_count=len(orders),
            orders=orders,
        )

    return sandbox_app


app = create_sandbox_app()
