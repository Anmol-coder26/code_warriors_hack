"""SQLite persistence and sanitized artifact storage for FAULTLINE."""

from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from backend.app.models.domain import (
    BugReport,
    EvidenceItem,
    FaultStrategyMetadata,
    RunLifecycleStatus,
    RunRecord,
    VerificationResult,
    WorkflowEvent,
)

SENSITIVE_HEADER_KEYS = {
    "authorization",
    "proxy-authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
    "x-auth-token",
    "x-antigravity-csrf-token",
}


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()


def sanitize_headers(headers: dict[str, str] | None) -> dict[str, str]:
    """Redact sensitive headers before persisting or exporting evidence."""
    if not headers:
        return {}
    sanitized: dict[str, str] = {}
    for k, v in headers.items():
        if k.lower() in SENSITIVE_HEADER_KEYS or "secret" in k.lower() or "token" in k.lower():
            sanitized[k] = "[REDACTED]"
        else:
            sanitized[k] = v
    return sanitized


class FaultlineStore:
    """SQLite-backed store for runs, chronological events, evidence metadata, reports, and agent sessions."""

    def __init__(self, db_path: str | Path, artifacts_dir: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.artifacts_dir = Path(artifacts_dir)
        self.artifacts_dir.mkdir(parents=True, exist_ok=True)
        self.init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(
            str(self.db_path),
            timeout=15.0,
            check_same_thread=False,
        )
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA busy_timeout=15000;")
            yield conn
            conn.commit()
        finally:
            conn.close()

    def init_schema(self) -> None:
        """Create tables for runs, events, evidence, reports, and agent sessions."""
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS runs (
                    run_id TEXT PRIMARY KEY,
                    workflow_id TEXT NOT NULL DEFAULT 'ordering_sandbox',
                    sandbox_mode TEXT NOT NULL,
                    experiment TEXT NOT NULL,
                    target_url TEXT NOT NULL,
                    logical_operation_id TEXT,
                    lifecycle_status TEXT NOT NULL,
                    verification_json TEXT,
                    strategy_metadata_json TEXT,
                    actual_outcome TEXT,
                    runtime_error TEXT,
                    created_at TEXT NOT NULL,
                    started_at TEXT,
                    completed_at TEXT,
                    evidence_ids_json TEXT NOT NULL DEFAULT '[]'
                );
                """
            )
            cols = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(runs);").fetchall()
            }
            if "workflow_id" not in cols:
                conn.execute(
                    "ALTER TABLE runs ADD COLUMN workflow_id TEXT NOT NULL DEFAULT 'ordering_sandbox';"
                )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id TEXT NOT NULL UNIQUE,
                    run_id TEXT NOT NULL,
                    timestamp TEXT NOT NULL,
                    phase TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    message TEXT NOT NULL,
                    data_json TEXT NOT NULL DEFAULT '{}'
                );
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_events_run ON events (run_id, id);"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS evidence (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    evidence_id TEXT NOT NULL UNIQUE,
                    run_id TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    label TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    content_type TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    metadata_json TEXT NOT NULL DEFAULT '{}'
                );
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_evidence_run ON evidence (run_id, id);"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS reports (
                    report_id TEXT PRIMARY KEY,
                    run_id TEXT NOT NULL UNIQUE,
                    generated_at TEXT NOT NULL,
                    report_json TEXT NOT NULL
                );
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS agent_sessions (
                    session_id TEXT PRIMARY KEY,
                    sandbox_mode TEXT NOT NULL,
                    planner_mode TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    completed_at TEXT,
                    steps_json TEXT NOT NULL DEFAULT '[]',
                    summary TEXT
                );
                """
            )

    def run_artifacts_dir(self, run_id: str) -> Path:
        """Return and ensure the isolated artifacts directory for a specific run."""
        safe_run_id = Path(run_id).name
        if safe_run_id != run_id or not safe_run_id:
            raise ValueError(f"Invalid run_id for artifact path: {run_id}")
        path = (self.artifacts_dir / safe_run_id).resolve()
        root = self.artifacts_dir.resolve()
        if not path.is_relative_to(root):
            raise ValueError("Path traversal detected in run_id")
        path.mkdir(parents=True, exist_ok=True)
        return path

    def resolve_evidence_file(self, run_id: str, evidence_id: str) -> tuple[EvidenceItem, Path]:
        """Safely resolve an evidence file path within the run's artifact directory."""
        item = self.get_evidence_item(run_id, evidence_id)
        if item is None:
            raise FileNotFoundError(f"Evidence {evidence_id} not found for run {run_id}")
        run_dir = self.run_artifacts_dir(run_id)
        candidate = (run_dir / item.filename).resolve()
        if not candidate.is_relative_to(run_dir):
            raise ValueError("Evidence filename escapes run artifact directory")
        if not candidate.exists() or not candidate.is_file():
            raise FileNotFoundError(f"Evidence artifact file missing: {item.filename}")
        return item, candidate

    def create_run(self, run: RunRecord) -> RunRecord:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO runs (
                    run_id, workflow_id, sandbox_mode, experiment, target_url, logical_operation_id,
                    lifecycle_status, verification_json, strategy_metadata_json,
                    actual_outcome, runtime_error, created_at, started_at, completed_at,
                    evidence_ids_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    run.run_id,
                    run.workflow_id,
                    run.sandbox_mode,
                    run.experiment,
                    run.target_url,
                    run.logical_operation_id,
                    run.lifecycle_status,
                    run.verification.model_dump_json() if run.verification else None,
                    run.strategy_metadata.model_dump_json() if run.strategy_metadata else None,
                    run.actual_outcome,
                    run.runtime_error,
                    run.created_at,
                    run.started_at,
                    run.completed_at,
                    json.dumps(run.evidence_ids),
                ),
            )
        return run

    def update_run(
        self,
        run_id: str,
        *,
        lifecycle_status: RunLifecycleStatus | None = None,
        logical_operation_id: str | None = None,
        verification: VerificationResult | None = None,
        strategy_metadata: FaultStrategyMetadata | None = None,
        actual_outcome: str | None = None,
        runtime_error: str | None = None,
        started_at: str | None = None,
        completed_at: str | None = None,
        evidence_ids: list[str] | None = None,
    ) -> RunRecord | None:
        existing = self.get_run(run_id)
        if existing is None:
            return None
        updated = existing.model_copy(
            update={
                k: v
                for k, v in {
                    "lifecycle_status": lifecycle_status,
                    "logical_operation_id": logical_operation_id,
                    "verification": verification,
                    "strategy_metadata": strategy_metadata,
                    "actual_outcome": actual_outcome,
                    "runtime_error": runtime_error,
                    "started_at": started_at,
                    "completed_at": completed_at,
                    "evidence_ids": evidence_ids,
                }.items()
                if v is not None
            }
        )
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE runs SET
                    lifecycle_status = ?,
                    logical_operation_id = ?,
                    verification_json = ?,
                    strategy_metadata_json = ?,
                    actual_outcome = ?,
                    runtime_error = ?,
                    started_at = ?,
                    completed_at = ?,
                    evidence_ids_json = ?
                WHERE run_id = ?;
                """,
                (
                    updated.lifecycle_status,
                    updated.logical_operation_id,
                    updated.verification.model_dump_json() if updated.verification else None,
                    updated.strategy_metadata.model_dump_json() if updated.strategy_metadata else None,
                    updated.actual_outcome,
                    updated.runtime_error,
                    updated.started_at,
                    updated.completed_at,
                    json.dumps(updated.evidence_ids),
                    run_id,
                ),
            )
        return updated

    @staticmethod
    def _row_to_run(row: sqlite3.Row) -> RunRecord:
        keys = row.keys()
        return RunRecord(
            run_id=row["run_id"],
            workflow_id=row["workflow_id"] if "workflow_id" in keys else "ordering_sandbox",
            sandbox_mode=row["sandbox_mode"],
            experiment=row["experiment"],
            target_url=row["target_url"],
            logical_operation_id=row["logical_operation_id"],
            lifecycle_status=row["lifecycle_status"],
            verification=(
                VerificationResult.model_validate_json(row["verification_json"])
                if row["verification_json"]
                else None
            ),
            strategy_metadata=(
                FaultStrategyMetadata.model_validate_json(row["strategy_metadata_json"])
                if row["strategy_metadata_json"]
                else None
            ),
            actual_outcome=row["actual_outcome"],
            runtime_error=row["runtime_error"],
            created_at=row["created_at"],
            started_at=row["started_at"],
            completed_at=row["completed_at"],
            evidence_ids=json.loads(row["evidence_ids_json"] or "[]"),
        )

    def get_run(self, run_id: str) -> RunRecord | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM runs WHERE run_id = ?;", (run_id,)).fetchone()
            return self._row_to_run(row) if row else None

    def list_runs(self, limit: int = 50) -> list[RunRecord]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM runs ORDER BY created_at DESC LIMIT ?;",
                (limit,),
            ).fetchall()
            return [self._row_to_run(row) for row in rows]

    def append_event(
        self,
        run_id: str,
        *,
        phase: str,
        event_type: str,
        message: str,
        data: dict[str, Any] | None = None,
    ) -> WorkflowEvent:
        event = WorkflowEvent(
            event_id=f"evt-{uuid.uuid4().hex[:12]}",
            run_id=run_id,
            timestamp=utc_now_iso(),
            phase=phase,  # type: ignore[arg-type]
            event_type=event_type,
            message=message,
            data=data or {},
        )
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO events (event_id, run_id, timestamp, phase, event_type, message, data_json)
                VALUES (?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    event.event_id,
                    event.run_id,
                    event.timestamp,
                    event.phase,
                    event.event_type,
                    event.message,
                    json.dumps(event.data),
                ),
            )
        return event

    def list_events(self, run_id: str) -> list[WorkflowEvent]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM events WHERE run_id = ? ORDER BY id ASC;",
                (run_id,),
            ).fetchall()
            return [
                WorkflowEvent(
                    event_id=r["event_id"],
                    run_id=r["run_id"],
                    timestamp=r["timestamp"],
                    phase=r["phase"],
                    event_type=r["event_type"],
                    message=r["message"],
                    data=json.loads(r["data_json"] or "{}"),
                )
                for r in rows
            ]

    def register_evidence(
        self,
        run_id: str,
        *,
        kind: str,
        label: str,
        filename: str,
        content_type: str,
        metadata: dict[str, Any] | None = None,
    ) -> EvidenceItem:
        safe_name = Path(filename).name
        if safe_name != filename:
            raise ValueError(f"Evidence filename must be a single path segment, got: {filename}")
        item = EvidenceItem(
            evidence_id=f"ev-{uuid.uuid4().hex[:12]}",
            run_id=run_id,
            kind=kind,  # type: ignore[arg-type]
            label=label,
            filename=safe_name,
            content_type=content_type,
            created_at=utc_now_iso(),
            metadata=metadata or {},
        )
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO evidence (evidence_id, run_id, kind, label, filename, content_type, created_at, metadata_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    item.evidence_id,
                    item.run_id,
                    item.kind,
                    item.label,
                    item.filename,
                    item.content_type,
                    item.created_at,
                    json.dumps(item.metadata),
                ),
            )
        return item

    def list_evidence(self, run_id: str) -> list[EvidenceItem]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM evidence WHERE run_id = ? ORDER BY id ASC;",
                (run_id,),
            ).fetchall()
            return [
                EvidenceItem(
                    evidence_id=r["evidence_id"],
                    run_id=r["run_id"],
                    kind=r["kind"],
                    label=r["label"],
                    filename=r["filename"],
                    content_type=r["content_type"],
                    created_at=r["created_at"],
                    metadata=json.loads(r["metadata_json"] or "{}"),
                )
                for r in rows
            ]

    def get_evidence_item(self, run_id: str, evidence_id: str) -> EvidenceItem | None:
        with self._connect() as conn:
            r = conn.execute(
                "SELECT * FROM evidence WHERE run_id = ? AND evidence_id = ?;",
                (run_id, evidence_id),
            ).fetchone()
            if r is None:
                return None
            return EvidenceItem(
                evidence_id=r["evidence_id"],
                run_id=r["run_id"],
                kind=r["kind"],
                label=r["label"],
                filename=r["filename"],
                content_type=r["content_type"],
                created_at=r["created_at"],
                metadata=json.loads(r["metadata_json"] or "{}"),
            )

    def save_report(self, report: BugReport) -> BugReport:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO reports (report_id, run_id, generated_at, report_json)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(run_id) DO UPDATE SET
                    report_id = excluded.report_id,
                    generated_at = excluded.generated_at,
                    report_json = excluded.report_json;
                """,
                (
                    report.report_id,
                    report.run_id,
                    report.generated_at,
                    report.model_dump_json(),
                ),
            )
        return report

    def get_report(self, run_id: str) -> BugReport | None:
        with self._connect() as conn:
            r = conn.execute("SELECT report_json FROM reports WHERE run_id = ?;", (run_id,)).fetchone()
            if r is None:
                return None
            return BugReport.model_validate_json(r["report_json"])

    def save_agent_session(
        self,
        *,
        session_id: str,
        sandbox_mode: str,
        planner_mode: str,
        status: str,
        created_at: str,
        completed_at: str | None,
        steps: list[dict[str, Any]],
        summary: str | None,
    ) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO agent_sessions (
                    session_id, sandbox_mode, planner_mode, status,
                    created_at, completed_at, steps_json, summary
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(session_id) DO UPDATE SET
                    status = excluded.status,
                    completed_at = excluded.completed_at,
                    steps_json = excluded.steps_json,
                    summary = excluded.summary;
                """,
                (
                    session_id,
                    sandbox_mode,
                    planner_mode,
                    status,
                    created_at,
                    completed_at,
                    json.dumps(steps),
                    summary,
                ),
            )

    def list_agent_sessions(self, limit: int = 20) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM agent_sessions ORDER BY created_at DESC LIMIT ?;",
                (limit,),
            ).fetchall()
            return [
                {
                    "session_id": r["session_id"],
                    "sandbox_mode": r["sandbox_mode"],
                    "planner_mode": r["planner_mode"],
                    "status": r["status"],
                    "created_at": r["created_at"],
                    "completed_at": r["completed_at"],
                    "steps": json.loads(r["steps_json"] or "[]"),
                    "summary": r["summary"],
                }
                for r in rows
            ]

    def get_agent_session(self, session_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            r = conn.execute(
                "SELECT * FROM agent_sessions WHERE session_id = ?;",
                (session_id,),
            ).fetchone()
            if r is None:
                return None
            return {
                "session_id": r["session_id"],
                "sandbox_mode": r["sandbox_mode"],
                "planner_mode": r["planner_mode"],
                "status": r["status"],
                "created_at": r["created_at"],
                "completed_at": r["completed_at"],
                "steps": json.loads(r["steps_json"] or "[]"),
                "summary": r["summary"],
            }
