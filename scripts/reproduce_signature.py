"""CLI script to run the signature post_commit_response_loss experiment against both modes."""

from __future__ import annotations

import asyncio
import json
import socket
import threading
import time
from pathlib import Path

import httpx
import uvicorn

from backend.app.core.config import Settings
from backend.app.database.store import FaultlineStore
from backend.app.engine.experiments.runner import RunManager
from backend.app.models.domain import RunCreateRequest
from sandbox.app import create_sandbox_app


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


async def main() -> None:
    sandbox_port = _free_port()
    sandbox_app = create_sandbox_app(Path("sandbox/data/sandbox.db"))
    config = uvicorn.Config(sandbox_app, host="127.0.0.1", port=sandbox_port, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    base_url = f"http://127.0.0.1:{sandbox_port}"
    while True:
        try:
            if httpx.get(f"{base_url}/api/health", timeout=0.5).status_code == 200:
                break
        except Exception:
            time.sleep(0.1)

    try:
        settings = Settings(sandbox_base_url=base_url)
        store = FaultlineStore(settings.faultline_db_path, settings.faultline_artifacts_dir)
        manager = RunManager(settings=settings, store=store)

        results = []
        for mode in ("vulnerable", "protected"):
            req = RunCreateRequest(sandbox_mode=mode, experiment="post_commit_response_loss")
            run = manager.create_run_record(req)
            done = await manager.execute_run(run.run_id, req)
            results.append(
                {
                    "sandbox_mode": mode,
                    "run_id": done.run_id,
                    "logical_operation_id": done.logical_operation_id,
                    "status": done.verification.status if done.verification else "unknown",
                    "actual_count": done.verification.actual_count if done.verification else None,
                    "expected_max_count": done.verification.expected_max_count if done.verification else None,
                    "details": done.actual_outcome,
                    "evidence_count": len(done.evidence_ids),
                }
            )
        print(json.dumps(results, indent=2))
    finally:
        server.should_exit = True
        thread.join(timeout=5.0)


if __name__ == "__main__":
    asyncio.run(main())
