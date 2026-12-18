"""SQLite persistence for the limited-capacity reservation test fixture."""

from __future__ import annotations

import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Literal

SandboxMode = Literal["vulnerable", "protected"]

RESERVATION_SLOTS: dict[str, int] = {
    "GPU Cluster Node 1": 5,
    "Conference Room A": 5,
    "Lab Bench 04": 5,
}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class CapacityExceededError(Exception):
    """Raised when a new reservation exceeds remaining slot capacity."""


class ReservationDatabase:
    """Persistent SQLite storage for vulnerable vs idempotent reservation workflows."""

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
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS reservation_capacity (
                    mode TEXT NOT NULL,
                    run_id TEXT NOT NULL,
                    slot_name TEXT NOT NULL,
                    total_capacity INTEGER NOT NULL,
                    reserved_seats INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (mode, run_id, slot_name)
                );
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS reservations_vulnerable (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    reservation_id TEXT NOT NULL UNIQUE,
                    run_id TEXT NOT NULL,
                    logical_operation_id TEXT NOT NULL,
                    slot_name TEXT NOT NULL,
                    seats INTEGER NOT NULL,
                    requester_name TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_res_vuln ON reservations_vulnerable (run_id, logical_operation_id);"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS reservations_protected (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    reservation_id TEXT NOT NULL UNIQUE,
                    run_id TEXT NOT NULL,
                    logical_operation_id TEXT NOT NULL,
                    slot_name TEXT NOT NULL,
                    seats INTEGER NOT NULL,
                    requester_name TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    UNIQUE(run_id, logical_operation_id)
                );
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_res_prot ON reservations_protected (run_id, logical_operation_id);"
            )

    @staticmethod
    def _table(mode: SandboxMode) -> str:
        return "reservations_vulnerable" if mode == "vulnerable" else "reservations_protected"

    @staticmethod
    def _row_to_dict(row: sqlite3.Row) -> dict:
        return {
            "id": row["id"],
            "reservation_id": row["reservation_id"],
            "run_id": row["run_id"],
            "logical_operation_id": row["logical_operation_id"],
            "slot_name": row["slot_name"],
            "seats": row["seats"],
            "requester_name": row["requester_name"],
            "created_at": row["created_at"],
        }

    def create_reservation(
        self,
        *,
        mode: SandboxMode,
        run_id: str,
        logical_operation_id: str,
        slot_name: str,
        seats: int,
        requester_name: str,
    ) -> tuple[dict, bool, int, int]:
        """Create a reservation and update slot capacity.

        Returns (reservation_dict, idempotent_replay, reserved_seats, total_capacity).
        """
        total_capacity = RESERVATION_SLOTS[slot_name]
        table = self._table(mode)
        reservation_id = f"RES-{uuid.uuid4().hex[:10].upper()}"
        created_at = _utc_now_iso()

        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            try:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO reservation_capacity (
                        mode, run_id, slot_name, total_capacity, reserved_seats
                    ) VALUES (?, ?, ?, ?, 0);
                    """,
                    (mode, run_id, slot_name, total_capacity),
                )
                cap_row = conn.execute(
                    """
                    SELECT total_capacity, reserved_seats
                    FROM reservation_capacity
                    WHERE mode = ? AND run_id = ? AND slot_name = ?;
                    """,
                    (mode, run_id, slot_name),
                ).fetchone()
                current_reserved = int(cap_row["reserved_seats"])

                if mode == "protected":
                    existing = conn.execute(
                        """
                        SELECT * FROM reservations_protected
                        WHERE run_id = ? AND logical_operation_id = ?;
                        """,
                        (run_id, logical_operation_id),
                    ).fetchone()
                    if existing is not None:
                        conn.execute("COMMIT;")
                        return self._row_to_dict(existing), True, current_reserved, total_capacity

                if current_reserved + seats > total_capacity:
                    conn.execute("ROLLBACK;")
                    raise CapacityExceededError(
                        f"Insufficient capacity for '{slot_name}': {total_capacity - current_reserved} remaining, requested {seats}"
                    )

                conn.execute(
                    f"""
                    INSERT INTO {table} (
                        reservation_id, run_id, logical_operation_id,
                        slot_name, seats, requester_name, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?);
                    """,
                    (
                        reservation_id,
                        run_id,
                        logical_operation_id,
                        slot_name,
                        seats,
                        requester_name,
                        created_at,
                    ),
                )
                new_reserved = current_reserved + seats
                conn.execute(
                    """
                    UPDATE reservation_capacity
                    SET reserved_seats = ?
                    WHERE mode = ? AND run_id = ? AND slot_name = ?;
                    """,
                    (new_reserved, mode, run_id, slot_name),
                )
                row = conn.execute(
                    f"SELECT * FROM {table} WHERE reservation_id = ?;",
                    (reservation_id,),
                ).fetchone()
                conn.execute("COMMIT;")
                return self._row_to_dict(row), False, new_reserved, total_capacity
            except sqlite3.IntegrityError:
                conn.execute("ROLLBACK;")
                if mode != "protected":
                    raise
                existing = conn.execute(
                    """
                    SELECT * FROM reservations_protected
                    WHERE run_id = ? AND logical_operation_id = ?;
                    """,
                    (run_id, logical_operation_id),
                ).fetchone()
                cap_row = conn.execute(
                    """
                    SELECT total_capacity, reserved_seats
                    FROM reservation_capacity
                    WHERE mode = ? AND run_id = ? AND slot_name = ?;
                    """,
                    (mode, run_id, slot_name),
                ).fetchone()
                if existing is None:
                    raise
                return (
                    self._row_to_dict(existing),
                    True,
                    int(cap_row["reserved_seats"]) if cap_row else 0,
                    total_capacity,
                )

    def inspect_operation(
        self,
        *,
        mode: SandboxMode,
        run_id: str,
        logical_operation_id: str | None = None,
    ) -> dict:
        table = self._table(mode)
        with self._connect() as conn:
            if logical_operation_id is not None:
                rows = conn.execute(
                    f"SELECT * FROM {table} WHERE run_id = ? AND logical_operation_id = ? ORDER BY id ASC;",
                    (run_id, logical_operation_id),
                ).fetchall()
            else:
                rows = conn.execute(
                    f"SELECT * FROM {table} WHERE run_id = ? ORDER BY id ASC;",
                    (run_id,),
                ).fetchall()
            cap_rows = conn.execute(
                """
                SELECT slot_name, total_capacity, reserved_seats
                FROM reservation_capacity
                WHERE mode = ? AND run_id = ?;
                """,
                (mode, run_id),
            ).fetchall()
            reservations = [self._row_to_dict(r) for r in rows]
            seats_consumed = sum(int(r["seats"]) for r in reservations)
            capacities = {
                c["slot_name"]: {
                    "total_capacity": int(c["total_capacity"]),
                    "reserved_seats": int(c["reserved_seats"]),
                    "remaining": int(c["total_capacity"]) - int(c["reserved_seats"]),
                }
                for c in cap_rows
            }
            return {
                "mode": mode,
                "run_id": run_id,
                "logical_operation_id": logical_operation_id,
                "committed_count": len(reservations),
                "seats_consumed": seats_consumed,
                "capacities": capacities,
                "reservations": reservations,
            }
