"""Abstract WorkflowAdapter interface decoupling generic engine from target app specifics."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from backend.app.engine.browser.runner import BrowserSession
from backend.app.engine.verification.verifier import OracleSnapshot
from backend.app.models.domain import SandboxMode
from backend.app.workflows.schema import WorkflowConfig


class WorkflowAdapter(ABC):
    """Contract separating application-specific mechanics from generic experiment execution."""

    config: WorkflowConfig

    @abstractmethod
    async def prepare(
        self,
        session: BrowserSession,
        *,
        sandbox_base_url: str,
        mode: SandboxMode,
        inputs: dict[str, Any],
    ) -> str:
        """Navigate, populate inputs, and return the stable client logical_operation_id."""

    @abstractmethod
    async def submit_operation(self, session: BrowserSession) -> None:
        """Trigger the primary state-mutating submission in the browser."""

    @abstractmethod
    async def retry_operation(self, session: BrowserSession, inputs: dict[str, Any]) -> None:
        """Retry the exact same logical operation after a failure or page reload."""

    @abstractmethod
    async def wait_for_terminal_status(self, session: BrowserSession) -> dict[str, str]:
        """Wait for browser-visible success or error state and return normalized status dict."""

    @abstractmethod
    def mutation_url_pattern(self, mode: SandboxMode) -> str:
        """Return the Playwright route glob pattern matching the mutation request."""

    @abstractmethod
    def mutation_method(self) -> str:
        """Return the HTTP method of the primary mutation request (e.g. POST)."""

    @abstractmethod
    async def query_independent_state(
        self,
        *,
        sandbox_base_url: str,
        mode: SandboxMode,
        run_id: str,
        logical_operation_id: str,
    ) -> OracleSnapshot:
        """Query the independent backend oracle for persisted application records."""

    @abstractmethod
    async def cleanup(self, session: BrowserSession) -> None:
        """Perform any workflow-specific cleanup after execution."""
