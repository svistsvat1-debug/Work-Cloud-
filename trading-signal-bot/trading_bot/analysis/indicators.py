from __future__ import annotations

from trading_bot.models import Candle


def closes(candles: list[Candle]) -> list[float]:
    return [c.close for c in candles]


def sma(values: list[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if period <= 0:
        return out
    running = 0.0
    for i, value in enumerate(values):
        running += value
        if i >= period:
            running -= values[i - period]
        if i >= period - 1:
            out[i] = running / period
    return out


def ema(values: list[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    k = 2 / (period + 1)
    seed = sum(values[:period]) / period
    out[period - 1] = seed
    prev = seed
    for i in range(period, len(values)):
        prev = values[i] * k + prev * (1 - k)
        out[i] = prev
    return out


def rsi(values: list[float], period: int = 14) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if len(values) <= period:
        return out
    gains = 0.0
    losses = 0.0
    for i in range(1, period + 1):
        delta = values[i] - values[i - 1]
        if delta >= 0:
            gains += delta
        else:
            losses -= delta
    avg_gain = gains / period
    avg_loss = losses / period
    out[period] = _rsi_from_avgs(avg_gain, avg_loss)
    for i in range(period + 1, len(values)):
        delta = values[i] - values[i - 1]
        gain = max(delta, 0.0)
        loss = max(-delta, 0.0)
        avg_gain = (avg_gain * (period - 1) + gain) / period
        avg_loss = (avg_loss * (period - 1) + loss) / period
        out[i] = _rsi_from_avgs(avg_gain, avg_loss)
    return out


def _rsi_from_avgs(avg_gain: float, avg_loss: float) -> float:
    if avg_loss == 0:
        return 100.0
    rs = avg_gain / avg_loss
    return 100 - (100 / (1 + rs))


def true_ranges(candles: list[Candle]) -> list[float]:
    ranges: list[float] = []
    prev_close = candles[0].close if candles else 0.0
    for i, candle in enumerate(candles):
        if i == 0:
            ranges.append(candle.range)
        else:
            ranges.append(
                max(
                    candle.high - candle.low,
                    abs(candle.high - prev_close),
                    abs(candle.low - prev_close),
                )
            )
        prev_close = candle.close
    return ranges


def atr(candles: list[Candle], period: int = 14) -> list[float | None]:
    tr = true_ranges(candles)
    return sma(tr, period)


def macd(
    values: list[float],
    fast: int = 12,
    slow: int = 26,
    signal: int = 9,
) -> tuple[list[float | None], list[float | None], list[float | None]]:
    ema_fast = ema(values, fast)
    ema_slow = ema(values, slow)
    macd_line: list[float | None] = [None] * len(values)
    for i in range(len(values)):
        if ema_fast[i] is not None and ema_slow[i] is not None:
            macd_line[i] = ema_fast[i] - ema_slow[i]  # type: ignore[operator]
    compact = [v for v in macd_line if v is not None]
    signal_compact = ema(compact, signal)
    signal_line: list[float | None] = [None] * len(values)
    hist: list[float | None] = [None] * len(values)
    compact_idx = 0
    for i, value in enumerate(macd_line):
        if value is None:
            continue
        sig = signal_compact[compact_idx]
        compact_idx += 1
        if sig is None:
            continue
        signal_line[i] = sig
        hist[i] = value - sig
    return macd_line, signal_line, hist


def last_number(values: list[float | None], default: float = 0.0) -> float:
    for value in reversed(values):
        if value is not None:
            return float(value)
    return default


def resample_candles(candles: list[Candle], minutes: int) -> list[Candle]:
    if minutes <= 1:
        return list(candles)
    bucket = minutes * 60
    grouped: dict[int, list[Candle]] = {}
    for candle in candles:
        key = candle.ts - (candle.ts % bucket)
        grouped.setdefault(key, []).append(candle)
    out: list[Candle] = []
    for key in sorted(grouped):
        chunk = grouped[key]
        out.append(
            Candle(
                ts=key,
                open=chunk[0].open,
                high=max(c.high for c in chunk),
                low=min(c.low for c in chunk),
                close=chunk[-1].close,
                volume=sum(c.volume for c in chunk),
            )
        )
    return out


def swing_levels(candles: list[Candle], lookback: int = 40, wing: int = 2) -> tuple[list[float], list[float]]:
    window = candles[-lookback:] if len(candles) > lookback else candles
    supports: list[float] = []
    resistances: list[float] = []
    if len(window) < wing * 2 + 1:
        return supports, resistances
    for i in range(wing, len(window) - wing):
        low = window[i].low
        high = window[i].high
        if all(low <= window[i - j].low and low <= window[i + j].low for j in range(1, wing + 1)):
            supports.append(low)
        if all(high >= window[i - j].high and high >= window[i + j].high for j in range(1, wing + 1)):
            resistances.append(high)
    return supports[-5:], resistances[-5:]


def nearest_level(price: float, levels: list[float]) -> float | None:
    if not levels:
        return None
    return min(levels, key=lambda level: abs(level - price))


def trend_label(ema_fast: float, ema_slow: float, close: float) -> str:
    if ema_fast > ema_slow and close >= ema_fast:
        return "up"
    if ema_fast < ema_slow and close <= ema_fast:
        return "down"
    if ema_fast > ema_slow:
        return "up_weak"
    if ema_fast < ema_slow:
        return "down_weak"
    return "flat"
