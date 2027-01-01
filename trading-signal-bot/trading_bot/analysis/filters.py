from __future__ import annotations

from trading_bot.analysis.indicators import (
    atr,
    closes,
    ema,
    last_number,
    macd,
    nearest_level,
    resample_candles,
    rsi,
    swing_levels,
    trend_label,
)
from trading_bot.analysis.patterns import BEARISH_PATTERNS, BULLISH_PATTERNS, detect_patterns
from trading_bot.models import Candidate, PairSeries, TimeframeView


def analyze_timeframe(candles, timeframe: str) -> TimeframeView | None:
    if len(candles) < 22:
        return None
    values = closes(candles)
    ema_fast = last_number(ema(values, 9))
    ema_slow = last_number(ema(values, 21))
    rsi_value = last_number(rsi(values, 14), 50.0)
    atr_value = last_number(atr(candles, 14))
    _, _, hist = macd(values)
    last_close = values[-1]
    return TimeframeView(
        timeframe=timeframe,
        trend=trend_label(ema_fast, ema_slow, last_close),
        ema_fast=ema_fast,
        ema_slow=ema_slow,
        rsi=rsi_value,
        atr=atr_value,
        macd_hist=last_number(hist),
        last_close=last_close,
    )


def analyze_pair(series: PairSeries, pattern_weights: dict[str, float] | None = None) -> Candidate | None:
    candles_1m = series.candles_1m
    if len(candles_1m) < 80:
        return None
    candles_5m = resample_candles(candles_1m, 5)
    candles_15m = resample_candles(candles_1m, 15)
    view_1m = analyze_timeframe(candles_1m, "1m")
    view_5m = analyze_timeframe(candles_5m, "5m")
    view_15m = analyze_timeframe(candles_15m, "15m")
    if not view_1m or not view_5m or not view_15m:
        return None

    patterns = detect_patterns(candles_1m)
    supports, resistances = swing_levels(candles_5m, lookback=50)
    price = candles_1m[-1].close
    support = nearest_level(price, supports)
    resistance = nearest_level(price, resistances)
    atr_pct = (view_5m.atr / price) * 100 if price else 0.0
    if atr_pct < 0.01:
        return None
    volume_ratio = _volume_ratio(candles_1m)

    bull_score, bull_reasons = _score_side(
        "CALL", view_15m, view_5m, view_1m, patterns, price, support, resistance, atr_pct, volume_ratio
    )
    bear_score, bear_reasons = _score_side(
        "PUT", view_15m, view_5m, view_1m, patterns, price, support, resistance, atr_pct, volume_ratio
    )

    weights = pattern_weights or {}
    bull_score *= _pattern_multiplier(patterns, weights, bullish=True)
    bear_score *= _pattern_multiplier(patterns, weights, bullish=False)

    if bull_score < 1 and bear_score < 1:
        return None
    if bull_score >= bear_score:
        direction = "CALL"
        score = bull_score
        reasons = bull_reasons
    else:
        direction = "PUT"
        score = bear_score
        reasons = bear_reasons

    wanted = direction_trend(direction)
    if not view_15m.trend.startswith(wanted) or view_5m.trend.startswith("down" if direction == "CALL" else "up"):
        return None

    expiration = 5
    if view_1m.trend.startswith(wanted) and abs(view_1m.macd_hist) > 0:
        expiration = 3
    elif view_15m.trend in {"up", "down"}:
        expiration = 5
    else:
        expiration = 15

    payout = float(series.payout or 0)
    is_otc = series.symbol.endswith("_otc")
    if payout:
        reasons.append(f"Виплата Pocket Option: {payout:.0f}%.")
    if is_otc:
        reasons.append("OTC-пара Pocket Option.")
        score += 4
    if payout >= 85:
        score += 8
    elif payout >= 75:
        score += 4
    elif 0 < payout < 60:
        score -= 10

    return Candidate(
        symbol=series.symbol,
        direction=direction,  # type: ignore[arg-type]
        score=round(score, 2),
        expiration_min=expiration,
        reasons=reasons[:8],
        patterns=patterns,
        metrics={
            "price": round(price, 6),
            "trend_15m": view_15m.trend,
            "trend_5m": view_5m.trend,
            "trend_1m": view_1m.trend,
            "rsi_5m": round(view_5m.rsi, 2),
            "rsi_1m": round(view_1m.rsi, 2),
            "atr_pct": round(atr_pct, 4),
            "macd_hist_5m": round(view_5m.macd_hist, 6),
            "support": round(support, 6) if support else 0.0,
            "resistance": round(resistance, 6) if resistance else 0.0,
            "patterns": ",".join(patterns) if patterns else "none",
            "volume_ratio": round(volume_ratio, 2),
            "payout": round(payout, 1),
            "otc": "yes" if is_otc else "no",
        },
        last_price=price,
        source=series.source,
    )


def direction_trend(direction: str) -> str:
    return "up" if direction == "CALL" else "down"


def rank_candidates(
    series_list: list[PairSeries],
    min_score: float = 55.0,
    limit: int = 7,
    pattern_weights: dict[str, float] | None = None,
) -> list[Candidate]:
    ranked: list[Candidate] = []
    for series in series_list:
        candidate = analyze_pair(series, pattern_weights=pattern_weights)
        if candidate and candidate.score >= min_score:
            payout = float(candidate.metrics.get("payout") or 0)
            if payout and payout < 70:
                continue
            ranked.append(candidate)
    ranked.sort(
        key=lambda item: (
            0 if str(item.metrics.get("otc")) == "yes" else 1,
            -float(item.metrics.get("payout") or 0),
            -item.score,
        )
    )
    return ranked[:limit]


def _score_side(
    direction: str,
    view_15m: TimeframeView,
    view_5m: TimeframeView,
    view_1m: TimeframeView,
    patterns: list[str],
    price: float,
    support: float | None,
    resistance: float | None,
    atr_pct: float,
    volume_ratio: float,
) -> tuple[float, list[str]]:
    score = 0.0
    reasons: list[str] = []
    wanted = "up" if direction == "CALL" else "down"
    opposite = "down" if direction == "CALL" else "up"

    if view_15m.trend == wanted:
        score += 24
        reasons.append(f"Тренд 15m у бік угоди ({view_15m.trend}).")
    elif view_15m.trend == f"{wanted}_weak":
        score += 14
        reasons.append(f"Слабкий тренд 15m у бік угоди ({view_15m.trend}).")
    elif view_15m.trend.startswith(opposite):
        score -= 18

    if view_5m.trend == wanted:
        score += 16
        reasons.append(f"Тренд 5m підтверджує напрямок ({view_5m.trend}).")
    elif view_5m.trend == f"{wanted}_weak":
        score += 8
    elif view_5m.trend.startswith(opposite):
        score -= 10

    if direction == "CALL" and 42 <= view_5m.rsi <= 78:
        score += 10
        reasons.append(f"RSI 5m={view_5m.rsi:.1f} у робочій зоні висхідного руху.")
    elif direction == "PUT" and 22 <= view_5m.rsi <= 58:
        score += 10
        reasons.append(f"RSI 5m={view_5m.rsi:.1f} у робочій зоні низхідного руху.")
    elif direction == "CALL" and view_5m.rsi > 84:
        # У сильному тренді RSI може довго лишатися високим.
        if view_15m.trend.startswith("up"):
            score -= 4
            reasons.append(f"RSI 5m={view_5m.rsi:.1f} високий, але тренд 15m ще вгору.")
        else:
            score -= 12
    elif direction == "PUT" and view_5m.rsi < 16:
        if view_15m.trend.startswith("down"):
            score -= 4
            reasons.append(f"RSI 5m={view_5m.rsi:.1f} низький, але тренд 15m ще вниз.")
        else:
            score -= 12

    if direction == "CALL" and view_5m.macd_hist >= -1e-12:
        score += 8
        reasons.append("MACD 5m підтримує зростання.")
    if direction == "PUT" and view_5m.macd_hist <= 1e-12:
        score += 8
        reasons.append("MACD 5m підтримує зниження.")

    aligned_patterns = BULLISH_PATTERNS if direction == "CALL" else BEARISH_PATTERNS
    hits = [p for p in patterns if p in aligned_patterns]
    if hits:
        score += 16
        reasons.append("Свічковий патерн: " + ", ".join(hits) + ".")
    if "doji" in patterns:
        score -= 4

    if direction == "CALL" and support and price > 0:
        dist = abs(price - support) / price * 100
        if dist <= max(atr_pct * 1.4, 0.05):
            score += 12
            reasons.append(f"Ціна біля підтримки {support:.5f}.")
    if direction == "PUT" and resistance and price > 0:
        dist = abs(price - resistance) / price * 100
        if dist <= max(atr_pct * 1.4, 0.05):
            score += 12
            reasons.append(f"Ціна біля опору {resistance:.5f}.")

    if 0.02 <= atr_pct <= 0.8:
        score += 6
    elif atr_pct > 1.5:
        score -= 8
        reasons.append("Занадто висока волатильність.")

    if view_1m.trend.startswith(wanted):
        score += 6

    if volume_ratio >= 1.35:
        score += 6
        reasons.append(f"Обсяг вищий за середній (x{volume_ratio:.2f}).")
    elif 0 < volume_ratio <= 0.55:
        score -= 5
        reasons.append("Обсяг нижчий за середній, ринок тихий.")

    return score, reasons


def _volume_ratio(candles) -> float:
    if len(candles) < 21:
        return 1.0
    recent = [c.volume for c in candles[-21:-1]]
    avg = sum(recent) / len(recent) if recent else 0.0
    if avg <= 0:
        return 1.0
    return candles[-1].volume / avg


def _pattern_multiplier(patterns: list[str], weights: dict[str, float], bullish: bool) -> float:
    relevant = BULLISH_PATTERNS if bullish else BEARISH_PATTERNS
    values = [weights.get(name, 1.0) for name in patterns if name in relevant]
    if not values:
        return 1.0
    return max(0.7, min(1.3, sum(values) / len(values)))
