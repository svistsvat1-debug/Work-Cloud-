from __future__ import annotations

from typing import Any

import httpx

from trading_bot.models import Candle

COINBASE_URL = "https://api.exchange.coinbase.com/products/{symbol}/candles"
HEADERS = {"User-Agent": "trading-signal-bot/1.0"}


async def fetch_coinbase_candles(
    client: httpx.AsyncClient,
    product: str,
    granularity: int = 60,
    limit: int = 500,
) -> list[Candle]:
    response = await client.get(
        COINBASE_URL.format(symbol=product),
        params={"granularity": granularity},
        headers=HEADERS,
        timeout=20.0,
    )
    response.raise_for_status()
    return parse_coinbase_candles(response.json(), limit=limit)


def parse_coinbase_candles(payload: list[Any], limit: int = 500) -> list[Candle]:
    candles: list[Candle] = []
    for row in payload:
        if not isinstance(row, (list, tuple)) or len(row) < 5:
            continue
        ts, low, high, open_, close = row[:5]
        volume = float(row[5]) if len(row) > 5 else 0.0
        candles.append(
            Candle(
                ts=int(ts),
                open=float(open_),
                high=float(high),
                low=float(low),
                close=float(close),
                volume=volume,
            )
        )
    candles.sort(key=lambda c: c.ts)
    return candles[-limit:]
