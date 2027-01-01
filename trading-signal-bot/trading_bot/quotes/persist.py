from __future__ import annotations

import sqlite3
from pathlib import Path

from trading_bot.models import Candle, PairSeries


class CandleArchive:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS candles (
                    symbol TEXT NOT NULL,
                    ts INTEGER NOT NULL,
                    open REAL NOT NULL,
                    high REAL NOT NULL,
                    low REAL NOT NULL,
                    close REAL NOT NULL,
                    volume REAL NOT NULL,
                    source TEXT NOT NULL,
                    PRIMARY KEY (symbol, ts)
                )
                """
            )

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.db_path)

    def save_series(self, series: PairSeries, keep: int = 1000) -> None:
        with self._connect() as conn:
            conn.executemany(
                """
                INSERT INTO candles(symbol, ts, open, high, low, close, volume, source)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(symbol, ts) DO UPDATE SET
                    open=excluded.open, high=excluded.high, low=excluded.low,
                    close=excluded.close, volume=excluded.volume, source=excluded.source
                """,
                [
                    (
                        series.symbol,
                        candle.ts,
                        candle.open,
                        candle.high,
                        candle.low,
                        candle.close,
                        candle.volume,
                        series.source,
                    )
                    for candle in series.candles_1m
                ],
            )
            conn.execute(
                """
                DELETE FROM candles
                WHERE symbol = ? AND ts NOT IN (
                    SELECT ts FROM candles WHERE symbol = ? ORDER BY ts DESC LIMIT ?
                )
                """,
                (series.symbol, series.symbol, keep),
            )

    def list_symbols(self) -> list[str]:
        with self._connect() as conn:
            rows = conn.execute("SELECT DISTINCT symbol FROM candles ORDER BY symbol").fetchall()
        return [str(row[0]) for row in rows]

    def load_series(self, symbol: str, limit: int = 500) -> PairSeries | None:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT ts, open, high, low, close, volume, source
                FROM candles WHERE symbol = ? ORDER BY ts DESC LIMIT ?
                """,
                (symbol, limit),
            ).fetchall()
        if not rows:
            return None
        rows = list(reversed(rows))
        candles = [
            Candle(ts=row[0], open=row[1], high=row[2], low=row[3], close=row[4], volume=row[5])
            for row in rows
        ]
        return PairSeries(symbol=symbol, source=rows[-1][6], candles_1m=candles)
