from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

from trading_bot.models import Signal


class SignalJournal:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS signals (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    symbol TEXT,
                    direction TEXT,
                    expiration_min INTEGER,
                    confidence INTEGER,
                    entry_price REAL,
                    engine TEXT,
                    skip INTEGER NOT NULL DEFAULT 0,
                    rationale TEXT,
                    patterns TEXT,
                    status TEXT NOT NULL DEFAULT 'pending',
                    exit_price REAL,
                    settled_at TEXT,
                    chat_id INTEGER
                );
                CREATE TABLE IF NOT EXISTS pattern_stats (
                    pattern TEXT PRIMARY KEY,
                    wins INTEGER NOT NULL DEFAULT 0,
                    losses INTEGER NOT NULL DEFAULT 0,
                    weight REAL NOT NULL DEFAULT 1.0
                );
                """
            )

    def log_signal(self, signal: Signal, chat_id: int | None = None) -> int:
        patterns: list[str] = []
        if signal.symbol:
            for candidate in signal.candidates:
                if candidate.symbol == signal.symbol:
                    patterns = candidate.patterns
                    break
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO signals (
                    created_at, symbol, direction, expiration_min, confidence,
                    entry_price, engine, skip, rationale, patterns, status, chat_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    signal.created_at.isoformat(),
                    signal.symbol,
                    signal.direction,
                    signal.expiration_min,
                    signal.confidence,
                    signal.entry_price,
                    signal.engine,
                    1 if signal.skip else 0,
                    json.dumps(signal.rationale, ensure_ascii=False),
                    json.dumps(patterns, ensure_ascii=False),
                    "skipped" if signal.skip else "pending",
                    chat_id,
                ),
            )
            return int(cur.lastrowid)

    def pending(self) -> list[sqlite3.Row]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM signals WHERE status = 'pending' AND skip = 0"
            ).fetchall()
        return list(rows)

    def settle(self, signal_id: int, status: str, exit_price: float) -> None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM signals WHERE id = ?", (signal_id,)).fetchone()
            conn.execute(
                """
                UPDATE signals
                SET status = ?, exit_price = ?, settled_at = ?
                WHERE id = ?
                """,
                (status, exit_price, datetime.now(timezone.utc).isoformat(), signal_id),
            )
            if row and status in {"win", "loss"}:
                patterns = json.loads(row["patterns"] or "[]")
                for pattern in patterns:
                    self._bump_pattern(conn, pattern, win=(status == "win"))

    def history(self, limit: int = 10) -> list[sqlite3.Row]:
        with self._connect() as conn:
            return list(
                conn.execute(
                    "SELECT * FROM signals ORDER BY id DESC LIMIT ?",
                    (limit,),
                ).fetchall()
            )

    def stats(self) -> dict[str, float | int]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT status, COUNT(*) AS n FROM signals WHERE skip = 0 GROUP BY status"
            ).fetchall()
        counts = {row["status"]: row["n"] for row in rows}
        wins = int(counts.get("win", 0))
        losses = int(counts.get("loss", 0))
        decided = wins + losses
        winrate = (wins / decided * 100) if decided else 0.0
        return {
            "pending": int(counts.get("pending", 0)),
            "wins": wins,
            "losses": losses,
            "draws": int(counts.get("draw", 0)),
            "winrate": round(winrate, 1),
        }

    def pattern_weights(self) -> dict[str, float]:
        with self._connect() as conn:
            rows = conn.execute("SELECT pattern, weight FROM pattern_stats").fetchall()
        return {row["pattern"]: float(row["weight"]) for row in rows}

    def due_for_settlement(self, now: datetime | None = None) -> list[sqlite3.Row]:
        now = now or datetime.now(timezone.utc)
        due: list[sqlite3.Row] = []
        for row in self.pending():
            created = datetime.fromisoformat(row["created_at"])
            if created.tzinfo is None:
                created = created.replace(tzinfo=timezone.utc)
            expiration = int(row["expiration_min"] or 0)
            if created + timedelta(minutes=expiration) <= now:
                due.append(row)
        return due

    def _bump_pattern(self, conn: sqlite3.Connection, pattern: str, win: bool) -> None:
        row = conn.execute(
            "SELECT wins, losses FROM pattern_stats WHERE pattern = ?",
            (pattern,),
        ).fetchone()
        wins = int(row["wins"]) if row else 0
        losses = int(row["losses"]) if row else 0
        if win:
            wins += 1
        else:
            losses += 1
        total = wins + losses
        winrate = wins / total if total else 0.5
        weight = max(0.7, min(1.3, 0.7 + winrate * 0.6))
        conn.execute(
            """
            INSERT INTO pattern_stats(pattern, wins, losses, weight)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(pattern) DO UPDATE SET
                wins = excluded.wins,
                losses = excluded.losses,
                weight = excluded.weight
            """,
            (pattern, wins, losses, weight),
        )
