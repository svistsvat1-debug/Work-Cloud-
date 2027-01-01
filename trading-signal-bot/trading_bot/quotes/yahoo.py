from __future__ import annotations

import logging
from typing import Any

import httpx

from trading_bot.models import Candle

logger = logging.getLogger(__name__)

YAHOO_URL = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
HEADERS = {"User-Agent": "Mozilla/5.0 trading-signal-bot/1.0"}


async def fetch_yahoo_candles(
    client: httpx.AsyncClient,
    yahoo_symbol: str,
    interval: str = "1m",
    range_: str = "1d",
    limit: int = 500,
) -> list[Candle]:
    url = YAHOO_URL.format(symbol=yahoo_symbol)
    response = await client.get(
        url,
        params={"interval": interval, "range": range_, "includePrePost": "false"},
        headers=HEADERS,
        timeout=20.0,
    )
    response.raise_for_status()
    payload = response.json()
    return parse_yahoo_chart(payload, limit=limit)


def parse_yahoo_chart(payload: dict[str, Any], limit: int = 500) -> list[Candle]:
    result = (payload.get("chart") or {}).get("result") or []
    if not result:
        return []
    node = result[0]
    timestamps = node.get("timestamp") or []
    quote = ((node.get("indicators") or {}).get("quote") or [{}])[0]
    opens = quote.get("open") or []
    highs = quote.get("high") or []
    lows = quote.get("low") or []
    closes = quote.get("close") or []
    volumes = quote.get("volume") or []
    candles: list[Candle] = []
    for i, ts in enumerate(timestamps):
        try:
            o, h, l, c = opens[i], highs[i], lows[i], closes[i]
        except IndexError:
            continue
        if None in (o, h, l, c):
            continue
        volume = 0.0
        if i < len(volumes) and volumes[i] is not None:
            volume = float(volumes[i])
        candles.append(
            Candle(
                ts=int(ts),
                open=float(o),
                high=float(h),
                low=float(l),
                close=float(c),
                volume=volume,
            )
        )
    return candles[-limit:]
