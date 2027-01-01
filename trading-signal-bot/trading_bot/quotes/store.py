from __future__ import annotations

import asyncio
from collections import deque

from trading_bot.models import Candle, PairSeries, utcnow


class CandleStore:
    def __init__(self, maxlen: int = 1000) -> None:
        self.maxlen = maxlen
        self._series: dict[str, PairSeries] = {}
        self._lock = asyncio.Lock()

    async def upsert(self, series: PairSeries) -> None:
        trimmed = series.candles_1m[-self.maxlen :]
        async with self._lock:
            previous = self._series.get(series.symbol)
            higher = series.higher_tf or (previous.higher_tf if previous else {})
            self._series[series.symbol] = PairSeries(
                symbol=series.symbol,
                source=series.source,
                candles_1m=trimmed,
                payout=series.payout,
                updated_at=utcnow(),
                higher_tf=higher,
            )

    async def clear(self) -> None:
        async with self._lock:
            self._series.clear()

    async def snapshot(self) -> list[PairSeries]:
        async with self._lock:
            return list(self._series.values())

    async def get(self, symbol: str) -> PairSeries | None:
        async with self._lock:
            return self._series.get(symbol)

    async def last_price(self, symbol: str) -> float | None:
        series = await self.get(symbol)
        return None if series is None else series.last_price

    def merge_candles(self, existing: list[Candle], incoming: list[Candle]) -> list[Candle]:
        by_ts = {c.ts: c for c in existing}
        for candle in incoming:
            by_ts[candle.ts] = candle
        merged = [by_ts[ts] for ts in sorted(by_ts)]
        if len(merged) > self.maxlen:
            merged = merged[-self.maxlen :]
        return merged


class RecentPrices:
    def __init__(self, maxlen: int = 20) -> None:
        self._prices: dict[str, deque[float]] = {}
        self.maxlen = maxlen

    def add(self, symbol: str, price: float) -> None:
        bucket = self._prices.setdefault(symbol, deque(maxlen=self.maxlen))
        bucket.append(price)
