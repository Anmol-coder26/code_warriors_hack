"""SQLite persistence layer for the FAULTLINE dual-mode test sandbox."""

from __future__ import annotations

import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Literal

SandboxMode = Literal["vulnerable", "protected"]

CATALOG_CENTS: dict[str, int] = {
    "Mechanical Keyboard": 12000,
    "USB-C Dock": 8500,
    "NVMe SSD 1TB": 9500,
    "Ergonomic Mouse": 6500,
}


def utc_now_iso() -> str:
    """Return an ISO-8601 UTC timestamp string."""
    return datetime.now(timezone.utc).isoformat()


class SandboxDatabase:
    """Persistent SQLite storage with distinct vulnerable and protected order tables."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(
            str(self.db_path),
            timeout=15.0,
            isolation_level=None,
            check_same_thread=False,
        )
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA busy_timeout=15000;")
            yield conn
        finally:
            conn.close()

    def init_schema(self) -> None:
        """Create vulnerable and protected order tables."""
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS orders_vulnerable (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    order_id TEXT NOT NULL UNIQUE,
                    run_id TEXT NOT NULL,
                    logical_operation_id TEXT NOT NULL,
                    item_name TEXT NOT NULL,
                    quantity INTEGER NOT NULL,
                    unit_price_cents INTEGER NOT NULL,
                    total_cents INTEGER NOT NULL,
                    customer_note TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_vuln_run_op
                ON orders_vulnerable (run_id, logical_operation_id);
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS orders_protected (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    order_id TEXT NOT NULL UNIQUE,
                    run_id TEXT NOT NULL,
                    logical_operation_id TEXT NOT NULL,
                    item_name TEXT NOT NULL,
                    quantity INTEGER NOT NULL,
                    unit_price_cents INTEGER NOT NULL,
                    total_cents INTEGER NOT NULL,
                    customer_note TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    UNIQUE(run_id, logical_operation_id)
                );
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_prot_run_op
                ON orders_protected (run_id, logical_operation_id);
                """
            )

    @staticmethod
    def _table_for_mode(mode: SandboxMode) -> str:
        if mode == "vulnerable":
            return "orders_vulnerable"
        if mode == "protected":
            return "orders_protected"
        raise ValueError(f"Unsupported sandbox mode: {mode}")

    @staticmethod
    def _row_to_dict(row: sqlite3.Row) -> dict:
        return {
            "id": row["id"],
            "order_id": row["order_id"],
            "run_id": row["run_id"],
            "logical_operation_id": row["logical_operation_id"],
            "item_name": row["item_name"],
            "quantity": row["quantity"],
            "unit_price_cents": row["unit_price_cents"],
            "total_cents": row["total_cents"],
            "customer_note": row["customer_note"],
            "created_at": row["created_at"],
        }

    def create_order(
        self,
        *,
        mode: SandboxMode,
        run_id: str,
        logical_operation_id: str,
        item_name: str,
        quantity: int,
        customer_note: str = "",
    ) -> tuple[dict, bool]:
        """Persist an order in the requested mode.

        Returns (order_dict, idempotent_replay).
        In vulnerable mode, every call inserts a new row (no idempotency check).
        In protected mode, UNIQUE(run_id, logical_operation_id) is enforced atomically;
        retrying or racing with the same logical_operation_id returns the original row.
        """
        unit_price_cents = CATALOG_CENTS[item_name]
        total_cents = unit_price_cents * quantity
        order_id = f"ORD-{uuid.uuid4().hex[:10].upper()}"
        created_at = utc_now_iso()
        table = self._table_for_mode(mode)

        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            try:
                conn.execute(
                    f"""
                    INSERT INTO {table} (
                        order_id, run_id, logical_operation_id,
                        item_name, quantity, unit_price_cents,
                        total_cents, customer_note, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    (
                        order_id,
                        run_id,
                        logical_operation_id,
                        item_name,
                        quantity,
                        unit_price_cents,
                        total_cents,
                        customer_note,
                        created_at,
                    ),
                )
                row = conn.execute(
                    f"SELECT * FROM {table} WHERE order_id = ?;",
                    (order_id,),
                ).fetchone()
                conn.execute("COMMIT;")
                return self._row_to_dict(row), False
            except sqlite3.IntegrityError:
                conn.execute("ROLLBACK;")
                if mode != "protected":
                    raise
                existing = conn.execute(
                    """
                    SELECT * FROM orders_protected
                    WHERE run_id = ? AND logical_operation_id = ?;
                    """,
                    (run_id, logical_operation_id),
                ).fetchone()
                if existing is None:
                    raise
                return self._row_to_dict(existing), True

    def list_orders(
        self,
        *,
        mode: SandboxMode,
        run_id: str | None = None,
        logical_operation_id: str | None = None,
    ) -> list[dict]:
        """Read orders from SQLite scoped by mode and optional run/operation IDs."""
        table = self._table_for_mode(mode)
        clauses: list[str] = []
        params: list[str] = []
        if run_id is not None:
            clauses.append("run_id = ?")
            params.append(run_id)
        if logical_operation_id is not None:
            clauses.append("logical_operation_id = ?")
            params.append(logical_operation_id)

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM {table} {where_sql} ORDER BY id ASC;",
                params,
            ).fetchall()
            return [self._row_to_dict(row) for row in rows]
