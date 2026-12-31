from trading_bot.analysis.patterns import detect_patterns
from trading_bot.models import Candle


def test_bullish_engulfing_detected() -> None:
    candles = [
        Candle(1, 1.10, 1.11, 1.09, 1.095),
        Candle(2, 1.094, 1.096, 1.090, 1.091),
        Candle(3, 1.090, 1.102, 1.089, 1.101),
    ]
    assert "bullish_engulfing" in detect_patterns(candles)


def test_hammer_detected() -> None:
    candles = [
        Candle(1, 1.10, 1.11, 1.09, 1.095),
        Candle(2, 1.095, 1.096, 1.094, 1.0945),
        Candle(3, 1.094, 1.095, 1.080, 1.0935),
    ]
    found = detect_patterns(candles)
    assert "hammer" in found or "bullish_pin" in found
