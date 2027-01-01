from __future__ import annotations

from trading_bot.models import Candle


def detect_patterns(candles: list[Candle]) -> list[str]:
    if len(candles) < 3:
        return []
    found: list[str] = []
    prev, last = candles[-2], candles[-1]
    if _bullish_engulfing(prev, last):
        found.append("bullish_engulfing")
    if _bearish_engulfing(prev, last):
        found.append("bearish_engulfing")
    if _hammer(last):
        found.append("hammer")
    if _shooting_star(last):
        found.append("shooting_star")
    if _doji(last):
        found.append("doji")
    if _inside_bar(prev, last):
        found.append("inside_bar")
    if _pin_bar_bull(last):
        found.append("bullish_pin")
    if _pin_bar_bear(last):
        found.append("bearish_pin")
    return found


def _bullish_engulfing(prev: Candle, last: Candle) -> bool:
    return (
        (not prev.bullish)
        and last.bullish
        and last.close >= prev.open
        and last.open <= prev.close
        and last.body > prev.body
    )


def _bearish_engulfing(prev: Candle, last: Candle) -> bool:
    return (
        prev.bullish
        and (not last.bullish)
        and last.open >= prev.close
        and last.close <= prev.open
        and last.body > prev.body
    )


def _hammer(candle: Candle) -> bool:
    return candle.lower_wick >= candle.body * 2 and candle.upper_wick <= candle.body * 0.4


def _shooting_star(candle: Candle) -> bool:
    return candle.upper_wick >= candle.body * 2 and candle.lower_wick <= candle.body * 0.4


def _doji(candle: Candle) -> bool:
    return candle.body <= candle.range * 0.12


def _inside_bar(prev: Candle, last: Candle) -> bool:
    return last.high <= prev.high and last.low >= prev.low


def _pin_bar_bull(candle: Candle) -> bool:
    return candle.lower_wick >= candle.range * 0.6 and candle.close >= candle.low + candle.range * 0.6


def _pin_bar_bear(candle: Candle) -> bool:
    return candle.upper_wick >= candle.range * 0.6 and candle.close <= candle.low + candle.range * 0.4


BULLISH_PATTERNS = {"bullish_engulfing", "hammer", "bullish_pin"}
BEARISH_PATTERNS = {"bearish_engulfing", "shooting_star", "bearish_pin"}
