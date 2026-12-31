from __future__ import annotations

import math
import random
import time

from trading_bot.models import Candle, PairSeries
from trading_bot.quotes.universe import PUBLIC_PAIRS


def generate_series(symbol: str, count: int = 500, seed: int | None = None) -> PairSeries:
    rng = random.Random(seed if seed is not None else hash(symbol) % 10_000)
    now = int(time.time())
    now -= now % 60
    price = 1.08 if "USD" in symbol and not symbol.startswith("BTC") else 100.0
    if symbol.startswith("BTC"):
        price = 64000.0
    elif symbol.startswith("ETH"):
        price = 3200.0
    candles: list[Candle] = []
    drift = 0.00015 if rng.random() > 0.5 else -0.00015
    for i in range(count):
        ts = now - (count - i) * 60
        shock = rng.gauss(0, 0.0007)
        wave = math.sin(i / 18) * 0.0004
        open_price = price
        close = max(0.0001, price * (1 + drift + shock + wave))
        high = max(open_price, close) * (1 + abs(rng.gauss(0, 0.00025)))
        low = min(open_price, close) * (1 - abs(rng.gauss(0, 0.00025)))
        candles.append(
            Candle(
                ts=ts,
                open=open_price,
                high=high,
                low=low,
                close=close,
                volume=abs(rng.gauss(100, 20)),
            )
        )
        price = close
    # Force a readable last pattern on half the symbols so filters have something to rank.
    if candles and rng.random() > 0.35:
        last = candles[-1]
        prev = candles[-2]
        if drift > 0:
            candles[-2] = Candle(prev.ts, prev.close * 1.0004, prev.close * 1.0006, prev.close * 0.9996, prev.close * 0.9997, prev.volume)
            candles[-1] = Candle(last.ts, candles[-2].close * 0.9998, last.close * 1.0012, candles[-2].close * 0.9995, candles[-2].close * 1.0010, last.volume)
        else:
            candles[-2] = Candle(prev.ts, prev.close * 0.9996, prev.close * 1.0004, prev.close * 0.9994, prev.close * 1.0003, prev.volume)
            candles[-1] = Candle(last.ts, candles[-2].close * 1.0002, candles[-2].close * 1.0004, last.close * 0.9988, candles[-2].close * 0.9990, last.volume)
    return PairSeries(symbol=symbol, source="synthetic", candles_1m=candles)


def generate_universe(count: int = 500) -> list[PairSeries]:
    return [generate_series(symbol, count=count) for symbol in PUBLIC_PAIRS]
