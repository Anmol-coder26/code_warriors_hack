"""Reusable Playwright Chromium session with loopback guard and evidence capture."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from playwright.async_api import (
    Browser,
    BrowserContext,
    ConsoleMessage,
    Page,
    Playwright,
    Request,
    Response,
    Route,
    async_playwright,
)

from backend.app.core.config import is_loopback_url
from backend.app.database.store import FaultlineStore, sanitize_headers
from backend.app.models.domain import EvidenceItem, SandboxMode
from backend.app.workflows.schema import BrowserStep


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class BrowserEvidenceCollector:
    """Collects console, network, and screenshot artifacts for a single run."""

    run_id: str
    store: FaultlineStore
    run_dir: Path
    console_events: list[dict[str, Any]] = field(default_factory=list)
    network_events: list[dict[str, Any]] = field(default_factory=list)
    blocked_external_urls: list[str] = field(default_factory=list)
    evidence_items: list[EvidenceItem] = field(default_factory=list)
    _logs_flushed: bool = False

    def record_console(self, msg: ConsoleMessage) -> None:
        self.console_events.append(
            {
                "timestamp": _utc_now(),
                "type": msg.type,
                "text": msg.text,
            }
        )

    def record_pageerror(self, err: Exception) -> None:
        self.console_events.append(
            {
                "timestamp": _utc_now(),
                "type": "pageerror",
                "text": str(err),
            }
        )

    def record_request(self, request: Request) -> None:
        if not is_loopback_url(request.url) and not request.url.startswith(("data:", "blob:", "about:")):
            return
        self.network_events.append(
            {
                "timestamp": _utc_now(),
                "event": "request",
                "method": request.method,
                "url": request.url,
                "resource_type": request.resource_type,
                "headers": sanitize_headers(request.headers),
            }
        )

    def record_response(self, response: Response) -> None:
        if not is_loopback_url(response.url):
            return
        self.network_events.append(
            {
                "timestamp": _utc_now(),
                "event": "response",
                "method": response.request.method,
                "url": response.url,
                "status": response.status,
                "headers": sanitize_headers(response.headers),
            }
        )

    def record_request_failed(self, request: Request) -> None:
        self.network_events.append(
            {
                "timestamp": _utc_now(),
                "event": "requestfailed",
                "method": request.method,
                "url": request.url,
                "failure": request.failure or "unknown_failure",
            }
        )

    async def capture_screenshot(self, page: Page, *, label: str, filename: str) -> EvidenceItem:
        target_path = self.run_dir / filename
        await page.screenshot(path=str(target_path), full_page=True)
        item = self.store.register_evidence(
            self.run_id,
            kind="screenshot",
            label=label,
            filename=filename,
            content_type="image/png",
            metadata={"url": page.url},
        )
        self.evidence_items.append(item)
        return item

    def flush_logs(self) -> list[EvidenceItem]:
        """Persist sanitized network and console JSON logs as evidence items (idempotent)."""
        if self._logs_flushed:
            return []
        self._logs_flushed = True
        net_path = self.run_dir / "network_log.json"
        net_path.write_text(
            json.dumps(
                {
                    "run_id": self.run_id,
                    "blocked_external_urls": self.blocked_external_urls,
                    "events": self.network_events,
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        net_item = self.store.register_evidence(
            self.run_id,
            kind="network_log",
            label="Sanitized browser network trace",
            filename="network_log.json",
            content_type="application/json",
            metadata={"event_count": len(self.network_events)},
        )
        self.evidence_items.append(net_item)

        con_path = self.run_dir / "console_log.json"
        con_path.write_text(
            json.dumps(
                {"run_id": self.run_id, "events": self.console_events},
                indent=2,
            ),
            encoding="utf-8",
        )
        con_item = self.store.register_evidence(
            self.run_id,
            kind="console_log",
            label="Browser console and pageerror log",
            filename="console_log.json",
            content_type="application/json",
            metadata={"event_count": len(self.console_events)},
        )
        self.evidence_items.append(con_item)
        return [net_item, con_item]


class BrowserSession:
    """Async context manager managing an isolated Chromium context restricted to loopback."""

    def __init__(
        self,
        *,
        run_id: str,
        store: FaultlineStore,
        headless: bool = True,
        timeout_ms: int = 15000,
    ) -> None:
        self.run_id = run_id
        self.store = store
        self.headless = headless
        self.timeout_ms = timeout_ms
        self._playwright: Playwright | None = None
        self._browser: Browser | None = None
        self._context: BrowserContext | None = None
        self.page: Page | None = None
        self.collector = BrowserEvidenceCollector(
            run_id=run_id,
            store=store,
            run_dir=store.run_artifacts_dir(run_id),
        )

    async def __aenter__(self) -> "BrowserSession":
        self._playwright = await async_playwright().start()
        self._browser = await self._playwright.chromium.launch(headless=self.headless)
        self._context = await self._browser.new_context(
            viewport={"width": 1280, "height": 840}
        )
        self._context.set_default_timeout(self.timeout_ms)

        async def _loopback_guard(route: Route) -> None:
            url = route.request.url
            if url.startswith(("data:", "blob:", "about:")):
                await route.continue_()
                return
            if not is_loopback_url(url):
                self.collector.blocked_external_urls.append(url)
                await route.abort("blockedbyclient")
                return
            await route.continue_()

        await self._context.route("**/*", _loopback_guard)
        self.page = await self._context.new_page()
        self.page.on("console", self.collector.record_console)
        self.page.on("pageerror", self.collector.record_pageerror)
        self.page.on("request", self.collector.record_request)
        self.page.on("response", self.collector.record_response)
        self.page.on("requestfailed", self.collector.record_request_failed)
        return self

    async def __aexit__(self, exc_type, exc_val, exc_tb) -> None:
        try:
            self.collector.flush_logs()
        finally:
            if self._context is not None:
                try:
                    await self._context.unroute_all(behavior="ignoreErrors")
                except Exception:
                    pass
                try:
                    await self._context.close()
                except Exception:
                    pass
            if self._browser is not None:
                try:
                    await self._browser.close()
                except Exception:
                    pass
            if self._playwright is not None:
                try:
                    await self._playwright.stop()
                except Exception:
                    pass

    async def open_sandbox(self, sandbox_base_url: str, mode: SandboxMode) -> str:
        """Navigate to the local sandbox page and return the client logical_operation_id."""
        assert self.page is not None
        if not is_loopback_url(sandbox_base_url):
            raise ValueError(f"Refusing non-loopback target URL: {sandbox_base_url}")

        target_url = f"{sandbox_base_url.rstrip('/')}/{mode}?run_id={self.run_id}"
        self.store.append_event(
            self.run_id,
            phase="browser",
            event_type="navigate",
            message=f"Navigating isolated Chromium context to {target_url}",
        )
        await self.page.goto(target_url, wait_until="domcontentloaded")
        op_locator = self.page.locator('[data-testid="logical-op-id"]')
        await op_locator.wait_for(state="visible")
        await self.page.wait_for_function(
            """() => {
                const el = document.querySelector('[data-testid="logical-op-id"]');
                return el && el.textContent && el.textContent.trim().startsWith('op-');
            }"""
        )
        logical_op_id = (await op_locator.inner_text()).strip()
        self.store.append_event(
            self.run_id,
            phase="browser",
            event_type="sandbox_ready",
            message=f"Sandbox UI ready with logical_operation_id={logical_op_id}",
            data={"logical_operation_id": logical_op_id},
        )
        return logical_op_id

    async def fill_order_form(self, *, item_name: str, quantity: int, customer_note: str) -> None:
        assert self.page is not None
        await self.page.locator('[data-testid="item-select"]').select_option(item_name)
        await self.page.locator('[data-testid="quantity-input"]').fill(str(quantity))
        await self.page.locator('[data-testid="note-input"]').fill(customer_note)

    async def navigate_and_wait_for_op_id(
        self,
        *,
        target_url: str,
        logical_op_selector: str,
        logical_op_prefix: str,
    ) -> str:
        """Navigate isolated Chromium context to target_url and read client logical_operation_id."""
        assert self.page is not None
        if not is_loopback_url(target_url):
            raise ValueError(f"Refusing non-loopback target URL: {target_url}")

        self.store.append_event(
            self.run_id,
            phase="browser",
            event_type="navigate",
            message=f"Navigating isolated Chromium context to {target_url}",
        )
        await self.page.goto(target_url, wait_until="domcontentloaded")
        op_locator = self.page.locator(logical_op_selector)
        await op_locator.wait_for(state="visible")
        await self.page.wait_for_function(
            """([sel, prefix]) => {
                const el = document.querySelector(sel);
                return Boolean(el && el.textContent && el.textContent.trim().startsWith(prefix));
            }""",
            arg=[logical_op_selector, logical_op_prefix],
        )
        logical_op_id = (await op_locator.inner_text()).strip()
        self.store.append_event(
            self.run_id,
            phase="browser",
            event_type="workflow_ready",
            message=f"Workflow UI ready with logical_operation_id={logical_op_id}",
            data={"logical_operation_id": logical_op_id},
        )
        return logical_op_id

    async def execute_step(self, step: BrowserStep, inputs: dict[str, Any]) -> str | None:
        """Execute a single allowlisted declarative BrowserStep (no arbitrary JS/shell/SQL)."""
        assert self.page is not None
        val = str(inputs[step.input_key]) if step.input_key and step.input_key in inputs else step.value
        if step.action == "select":
            assert step.selector is not None and val is not None
            await self.page.locator(step.selector).select_option(val)
        elif step.action == "fill":
            assert step.selector is not None and val is not None
            await self.page.locator(step.selector).fill(val)
        elif step.action == "click":
            assert step.selector is not None
            await self.page.locator(step.selector).click()
        elif step.action == "wait_visible":
            assert step.selector is not None
            await self.page.locator(step.selector).wait_for(state="visible")
        elif step.action == "read_text":
            assert step.selector is not None
            return (await self.page.locator(step.selector).inner_text()).strip()
        elif step.action == "screenshot":
            fname = val or "step_capture.png"
            await self.collector.capture_screenshot(
                self.page,
                label=step.label or "Declarative step screenshot",
                filename=fname,
            )
        elif step.action == "navigate":
            if val:
                if not is_loopback_url(val):
                    raise ValueError(f"Refusing non-loopback navigate step: {val}")
                await self.page.goto(val, wait_until="domcontentloaded")
        else:
            raise ValueError(f"Unsupported BrowserStep action: {step.action}")
        return None

    async def read_status_box(
        self,
        *,
        status_selector: str = '[data-testid="order-status"]',
        headline_selector: str = '[data-testid="status-headline"]',
        details_selector: str = '[data-testid="order-result-details"]',
    ) -> dict[str, str]:
        assert self.page is not None
        box = self.page.locator(status_selector)
        status_val = await box.get_attribute("data-status") or "unknown"
        headline = await self.page.locator(headline_selector).inner_text()
        details = await self.page.locator(details_selector).inner_text()
        return {
            "status": status_val,
            "headline": headline.strip(),
            "details": details.strip(),
        }

    async def wait_for_terminal_status(
        self,
        *,
        status_selector: str = '[data-testid="order-status"]',
        headline_selector: str = '[data-testid="status-headline"]',
        details_selector: str = '[data-testid="order-result-details"]',
    ) -> dict[str, str]:
        assert self.page is not None
        await self.page.wait_for_function(
            """(sel) => {
                const el = document.querySelector(sel);
                if (!el) return false;
                const s = el.getAttribute('data-status');
                return s === 'success' || s === 'error';
            }""",
            arg=status_selector,
        )
        return await self.read_status_box(
            status_selector=status_selector,
            headline_selector=headline_selector,
            details_selector=details_selector,
        )

    async def read_ui_status(self) -> dict[str, str]:
        return await self.read_status_box()


EvidenceCollector = BrowserEvidenceCollector
