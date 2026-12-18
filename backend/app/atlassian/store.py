"""Installation-scoped SQLite storage for Forge Jira links, investigations, and bug dedup."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from pydantic import BaseModel, Field

from backend.app.database.store import FaultlineStore, utc_now_iso
from backend.app.models.domain import RunRecord, SandboxMode


class ForgeInvestigationRecord(BaseModel):
    """Persisted mapping between an Atlassian installation, Jira issue, and a FAULTLINE RunRecord."""

    investigation_id: str
    installation_id: str
    issue_key: str
    project_key: str = ""
    issue_summary: str = ""
    source_requirement: str = ""
    source_field: str = "description"
    proposed_invariant_id: str = ""
    workflow_id: str
    sandbox_mode: SandboxMode
    experiment: str
    run_id: str
    created_by: str | None = None
    created_at: str


class JiraBugLinkRecord(BaseModel):
    """Persisted record linking a generated Jira bug to its verified finding and source issue."""

    link_id: str
    installation_id: str
    source_issue_key: str
    investigation_id: str
    run_id: str
    bug_issue_key: str
    bug_issue_url: str | None = None
    project_key: str
    invariant_id: str
    created_by: str | None = None
    created_at: str


class EvaluatedCondition(BaseModel):
    investigation_id: str
    run_id: str
    workflow_id: str
    sandbox_mode: SandboxMode
    experiment: str
    invariant_id: str
    verification_status: str
    actual_count: int | None = None
    expected_max_count: int | None = None
    completed_at: str | None = None


class ReleaseConfidenceAssessment(BaseModel):
    """Conditional, non-fabricated release assessment strictly bounded to evaluated runs."""

    issue_key: str
    status: str  # VERIFIED FOR TESTED CONDITIONS | INVARIANT VIOLATED | INCONCLUSIVE | NOT TESTED
    summary: str
    evaluated_conditions: list[EvaluatedCondition] = Field(default_factory=list)
    disclosure: str = (
        "Assessment reflects ONLY the explicitly listed workflows, modes, and fault experiments executed "
        "against authorized test targets. Unlisted scenarios remain unverified."
    )


class ForgeStore:
    """Tenant-isolated SQLite persistence layered cleanly alongside FaultlineStore."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA busy_timeout=15000;")
            yield conn
            conn.commit()
        finally:
            conn.close()

    def init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS forge_investigations (
                    investigation_id TEXT PRIMARY KEY,
                    installation_id TEXT NOT NULL,
                    issue_key TEXT NOT NULL,
                    project_key TEXT NOT NULL DEFAULT '',
                    issue_summary TEXT NOT NULL DEFAULT '',
                    source_requirement TEXT NOT NULL DEFAULT '',
                    source_field TEXT NOT NULL DEFAULT 'description',
                    proposed_invariant_id TEXT NOT NULL DEFAULT '',
                    workflow_id TEXT NOT NULL,
                    sandbox_mode TEXT NOT NULL,
                    experiment TEXT NOT NULL,
                    run_id TEXT NOT NULL,
                    created_by TEXT,
                    created_at TEXT NOT NULL
                );
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_forge_inv_install_issue "
                "ON forge_investigations (installation_id, issue_key, created_at DESC);"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS jira_bug_links (
                    link_id TEXT PRIMARY KEY,
                    installation_id TEXT NOT NULL,
                    source_issue_key TEXT NOT NULL,
                    investigation_id TEXT NOT NULL,
                    run_id TEXT NOT NULL,
                    bug_issue_key TEXT NOT NULL,
                    bug_issue_url TEXT,
                    project_key TEXT NOT NULL DEFAULT '',
                    invariant_id TEXT NOT NULL DEFAULT '',
                    created_by TEXT,
                    created_at TEXT NOT NULL
                );
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_bug_links_install_issue "
                "ON jira_bug_links (installation_id, source_issue_key, created_at DESC);"
            )

    def create_investigation(self, record: ForgeInvestigationRecord) -> ForgeInvestigationRecord:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO forge_investigations (
                    investigation_id, installation_id, issue_key, project_key,
                    issue_summary, source_requirement, source_field, proposed_invariant_id,
                    workflow_id, sandbox_mode, experiment, run_id, created_by, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.investigation_id,
                    record.installation_id,
                    record.issue_key,
                    record.project_key,
                    record.issue_summary,
                    record.source_requirement,
                    record.source_field,
                    record.proposed_invariant_id,
                    record.workflow_id,
                    record.sandbox_mode,
                    record.experiment,
                    record.run_id,
                    record.created_by,
                    record.created_at,
                ),
            )
        return record

    def get_investigation(
        self, *, installation_id: str, investigation_id: str
    ) -> ForgeInvestigationRecord | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM forge_investigations
                WHERE installation_id = ? AND investigation_id = ?
                """,
                (installation_id, investigation_id),
            ).fetchone()
        return ForgeInvestigationRecord(**dict(row)) if row else None

    def list_investigations(
        self,
        *,
        installation_id: str,
        issue_key: str | None = None,
        limit: int = 50,
    ) -> list[ForgeInvestigationRecord]:
        with self._connect() as conn:
            if issue_key:
                rows = conn.execute(
                    """
                    SELECT * FROM forge_investigations
                    WHERE installation_id = ? AND issue_key = ?
                    ORDER BY created_at DESC LIMIT ?
                    """,
                    (installation_id, issue_key, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM forge_investigations
                    WHERE installation_id = ?
                    ORDER BY created_at DESC LIMIT ?
                    """,
                    (installation_id, limit),
                ).fetchall()
        return [ForgeInvestigationRecord(**dict(r)) for r in rows]

    def count_recent_investigations(self, *, installation_id: str, window_seconds: int = 3600) -> int:
        cutoff = (datetime.now(timezone.utc) - timedelta(seconds=window_seconds)).isoformat()
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT COUNT(*) AS cnt FROM forge_investigations
                WHERE installation_id = ? AND created_at >= ?
                """,
                (installation_id, cutoff),
            ).fetchone()
        return int(row["cnt"]) if row else 0

    def find_existing_bug_for_run(
        self, *, installation_id: str, source_issue_key: str, run_id: str
    ) -> JiraBugLinkRecord | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM jira_bug_links
                WHERE installation_id = ? AND source_issue_key = ? AND run_id = ?
                ORDER BY created_at DESC LIMIT 1
                """,
                (installation_id, source_issue_key, run_id),
            ).fetchone()
        return JiraBugLinkRecord(**dict(row)) if row else None

    def record_bug_link(self, link: JiraBugLinkRecord) -> JiraBugLinkRecord:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO jira_bug_links (
                    link_id, installation_id, source_issue_key, investigation_id,
                    run_id, bug_issue_key, bug_issue_url, project_key,
                    invariant_id, created_by, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    link.link_id,
                    link.installation_id,
                    link.source_issue_key,
                    link.investigation_id,
                    link.run_id,
                    link.bug_issue_key,
                    link.bug_issue_url,
                    link.project_key,
                    link.invariant_id,
                    link.created_by,
                    link.created_at,
                ),
            )
        return link

    def list_bug_links(
        self, *, installation_id: str, source_issue_key: str | None = None
    ) -> list[JiraBugLinkRecord]:
        with self._connect() as conn:
            if source_issue_key:
                rows = conn.execute(
                    """
                    SELECT * FROM jira_bug_links
                    WHERE installation_id = ? AND source_issue_key = ?
                    ORDER BY created_at DESC
                    """,
                    (installation_id, source_issue_key),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM jira_bug_links
                    WHERE installation_id = ?
                    ORDER BY created_at DESC
                    """,
                    (installation_id,),
                ).fetchall()
        return [JiraBugLinkRecord(**dict(r)) for r in rows]

    def compute_release_confidence(
        self,
        *,
        installation_id: str,
        issue_key: str,
        store: FaultlineStore,
    ) -> ReleaseConfidenceAssessment:
        """Compute exact Release Confidence Assessment strictly from persisted runs for this installation."""
        invs = self.list_investigations(installation_id=installation_id, issue_key=issue_key, limit=100)
        if not invs:
            return ReleaseConfidenceAssessment(
                issue_key=issue_key,
                status="NOT TESTED",
                summary=f"No FAULTLINE investigations executed yet for {issue_key}.",
                evaluated_conditions=[],
            )

        conditions: list[EvaluatedCondition] = []
        has_failed = False
        has_passed = False
        has_inconclusive = False

        for inv in invs:
            run: RunRecord | None = store.get_run(inv.run_id)
            if run is None:
                continue
            ver_status = run.verification.status if run.verification else run.lifecycle_status
            if ver_status == "failed":
                has_failed = True
            elif ver_status == "passed":
                has_passed = True
            elif ver_status in {"inconclusive", "blocked", "error"}:
                has_inconclusive = True

            conditions.append(
                EvaluatedCondition(
                    investigation_id=inv.investigation_id,
                    run_id=inv.run_id,
                    workflow_id=inv.workflow_id,
                    sandbox_mode=inv.sandbox_mode,
                    experiment=inv.experiment,
                    invariant_id=(
                        run.verification.invariant if run.verification else inv.proposed_invariant_id
                    ),
                    verification_status=ver_status,
                    actual_count=run.verification.actual_count if run.verification else None,
                    expected_max_count=run.verification.expected_max_count if run.verification else None,
                    completed_at=run.completed_at,
                )
            )

        # Latest run failed overrides general status cleanly, while distinguishing vulnerable vs protected:
        # Check if latest vulnerable run failed AND there is a protected pass, report accurately!
        vulnerable_failed = any(
            c.sandbox_mode == "vulnerable" and c.verification_status == "failed" for c in conditions
        )
        protected_failed = any(
            c.sandbox_mode == "protected" and c.verification_status == "failed" for c in conditions
        )
        protected_passed = any(
            c.sandbox_mode == "protected" and c.verification_status == "passed" for c in conditions
        )

        if protected_failed or (vulnerable_failed and not protected_passed):
            status_label = "INVARIANT VIOLATED"
            summary = (
                f"Independent database verification detected an invariant violation in "
                f"{sum(1 for c in conditions if c.verification_status == 'failed')} evaluated condition(s)."
            )
        elif has_passed and vulnerable_failed and protected_passed:
            # Show transparently that vulnerable failed while protected passed! Wait: Codegeist spec wants
            # INVARIANT VIOLATED if latest failed OR VERIFIED FOR TESTED CONDITIONS when protected verified:
            latest = conditions[0]
            if latest.verification_status == "failed":
                status_label = "INVARIANT VIOLATED"
                summary = (
                    f"Latest investigation ({latest.workflow_id} [{latest.sandbox_mode}]) violated invariant "
                    f"{latest.invariant_id}; protected remediation also verified."
                )
            else:
                status_label = "VERIFIED FOR TESTED CONDITIONS"
                summary = (
                    f"Vulnerable target reproduced the defect; protected comparison ({latest.workflow_id}) "
                    f"verified invariant preservation across tested conditions."
                )
        elif has_passed and not has_failed:
            status_label = "VERIFIED FOR TESTED CONDITIONS"
            summary = f"All {len(conditions)} evaluated condition(s) preserved tested business invariants."
        elif has_inconclusive or any(c.verification_status in {"queued", "running"} for c in conditions):
            status_label = "INCONCLUSIVE"
            summary = "Investigation is incomplete or lacked required fault preconditions."
        else:
            status_label = "NOT TESTED"
            summary = "No verified execution outcomes recorded yet."

        return ReleaseConfidenceAssessment(
            issue_key=issue_key,
            status=status_label,
            summary=summary,
            evaluated_conditions=conditions,
        )
