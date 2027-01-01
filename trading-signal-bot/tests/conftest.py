from __future__ import annotations

from trading_bot.models import Candle


def make_trend_candles(
    n: int = 500,
    start: float = 1.1000,
    step: float = 0.00015,
    bullish: bool = True,
    ts0: int = 1_699_999_800,
) -> list[Candle]:
    candles: list[Candle] = []
    price = start
    direction = 1 if bullish else -1
    for i in range(n):
        pullback = (i % 9 == 0) and i > 0
        move = -direction * step * 0.6 if pullback else direction * step
        open_price = price
        close = price + move
        high = max(open_price, close) + step * 0.3
        low = min(open_price, close) - step * 0.3
        candles.append(
            Candle(
                ts=ts0 + i * 60,
                open=open_price,
                high=high,
                low=low,
                close=close,
                volume=100 + i % 7,
            )
        )
        price = close
    return candles
