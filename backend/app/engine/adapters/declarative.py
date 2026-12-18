"""Generic WorkflowAdapter driven by validated declarative WorkflowConfig definitions."""

from __future__ import annotations

from typing import Any

import httpx

from backend.app.core.config import is_loopback_url
from backend.app.engine.adapters.base import WorkflowAdapter
from backend.app.engine.browser.runner import BrowserSession
from backend.app.engine.verification.verifier import OracleSnapshot
from backend.app.models.domain import SandboxMode
from backend.app.workflows.schema import WorkflowConfig


class DeclarativeWorkflowAdapter(WorkflowAdapter):
    """Drives any local workflow matching a Pydantic-validated WorkflowConfig."""

    def __init__(self, config: WorkflowConfig) -> None:
        self.config = config

    def merge_inputs(self, overrides: dict[str, Any]) -> dict[str, Any]:
        merged: dict[str, Any] = dict(self.config.default_inputs)
        for k, v in overrides.items():
            if v is not None:
                merged[k] = v
        return merged

    async def prepare(
        self,
        session: BrowserSession,
        *,
        sandbox_base_url: str,
        mode: SandboxMode,
        inputs: dict[str, Any],
    ) -> str:
        if mode not in self.config.supported_modes:
            raise ValueError(f"Mode '{mode}' not supported by workflow '{self.config.workflow_id}'")
        target_url = self.config.resolve_target_url(
            base_url=sandbox_base_url,
            mode=mode,
            run_id=session.run_id,
            authorized_base_url=sandbox_base_url,
        )
        logical_op_id = await session.navigate_and_wait_for_op_id(
            target_url=target_url,
            logical_op_selector=self.config.logical_operation_id_selector,
            logical_op_prefix=self.config.logical_operation_id_prefix,
        )
        merged = self.merge_inputs(inputs)
        for step in self.config.prepare_steps:
            await session.execute_step(step, merged)
        return logical_op_id

    async def populate_inputs(self, session: BrowserSession, inputs: dict[str, Any]) -> None:
        merged = self.merge_inputs(inputs)
        for step in self.config.prepare_steps:
            await session.execute_step(step, merged)

    async def submit_operation(self, session: BrowserSession) -> None:
        assert session.page is not None
        await session.page.locator(self.config.submit_button_selector).click()

    async def retry_operation(self, session: BrowserSession, inputs: dict[str, Any]) -> None:
        assert session.page is not None
        retry_btn = session.page.locator(self.config.retry_button_selector)
        if await retry_btn.is_visible():
            await retry_btn.click()
            return
        await self.populate_inputs(session, inputs)
        await self.submit_operation(session)

    async def wait_for_terminal_status(self, session: BrowserSession) -> dict[str, str]:
        return await session.wait_for_terminal_status(
            status_selector=self.config.status_container_selector,
            headline_selector=self.config.status_headline_selector,
            details_selector=self.config.status_details_selector,
        )

    def mutation_url_pattern(self, mode: SandboxMode) -> str:
        return self.config.resolve_mutation_pattern(mode)

    def mutation_method(self) -> str:
        return self.config.mutation_request.method

    async def query_independent_state(
        self,
        *,
        sandbox_base_url: str,
        mode: SandboxMode,
        run_id: str,
        logical_operation_id: str,
    ) -> OracleSnapshot:
        oracle_url = self.config.resolve_oracle_url(
            base_url=sandbox_base_url,
            mode=mode,
            run_id=run_id,
            logical_operation_id=logical_operation_id,
        )
        if not is_loopback_url(oracle_url):
            raise ValueError(f"Refusing non-loopback oracle URL: {oracle_url}")
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(oracle_url)
            resp.raise_for_status()
            payload = resp.json()
        return OracleSnapshot(
            mode=mode,
            run_id=run_id,
            logical_operation_id=logical_operation_id,
            committed_count=int(payload[self.config.oracle_count_field]),
            orders=list(payload.get(self.config.oracle_records_field, [])),
            raw_payload=payload,
        )

    async def cleanup(self, session: BrowserSession) -> None:
        if session.page is not None:
            try:
                await session.page.unroute_all(behavior="ignoreErrors")
            except Exception:
                pass
