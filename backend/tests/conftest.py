"""Shared pytest fixtures including a real loopback Uvicorn sandbox server."""

from __future__ import annotations

import socket
import threading
import time
from pathlib import Path
from typing import Iterator

import httpx
import pytest
import uvicorn

from backend.app.core.config import Settings
from backend.app.database.store import FaultlineStore
from sandbox.app import create_sandbox_app


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@pytest.fixture()
def sandbox_server(tmp_path: Path) -> Iterator[dict[str, str]]:
    """Run a real loopback HTTP sandbox server backed by an isolated SQLite DB."""
    db_path = tmp_path / "sandbox_test.db"
    sandbox_app = create_sandbox_app(db_path=db_path)
    port = _find_free_port()
    config = uvicorn.Config(
        app=sandbox_app,
        host="127.0.0.1",
        port=port,
        log_level="warning",
    )
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    base_url = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        try:
            r = httpx.get(f"{base_url}/api/health", timeout=0.5)
            if r.status_code == 200:
                break
        except Exception:
            time.sleep(0.1)
    else:
        server.should_exit = True
        raise RuntimeError("Timed out waiting for test sandbox server to start")

    try:
        yield {"base_url": base_url, "db_path": str(db_path)}
    finally:
        server.should_exit = True
        thread.join(timeout=5.0)


@pytest.fixture()
def faultline_env(tmp_path: Path, sandbox_server: dict[str, str]) -> tuple[Settings, FaultlineStore]:
    """Return isolated Settings and FaultlineStore pointed at the test sandbox server."""
    db_path = tmp_path / "faultline_test.db"
    artifacts_dir = tmp_path / "artifacts"
    settings = Settings(
        faultline_db_path=db_path,
        faultline_artifacts_dir=artifacts_dir,
        sandbox_base_url=sandbox_server["base_url"],
        sandbox_db_path=Path(sandbox_server["db_path"]),
        playwright_headless=True,
        playwright_timeout_ms=15000,
        gemini_api_key="",
    )
    store = FaultlineStore(db_path=db_path, artifacts_dir=artifacts_dir)
    return settings, store
