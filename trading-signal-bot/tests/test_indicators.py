from trading_bot.analysis.indicators import ema, resample_candles, rsi, sma
from tests.conftest import make_trend_candles


def test_sma_and_ema_follow_uptrend() -> None:
    values = [float(i) for i in range(1, 31)]
    sma_values = sma(values, 5)
    ema_values = ema(values, 5)
    assert sma_values[4] == 3.0
    assert ema_values[-1] is not None
    assert ema_values[-1] > ema_values[10]


def test_rsi_is_high_in_strong_uptrend() -> None:
    values = [1.0 + i * 0.01 for i in range(40)]
    result = rsi(values, 14)
    assert result[-1] is not None
    assert result[-1] > 70


def test_resample_builds_five_minute_candles() -> None:
    candles = make_trend_candles(15)
    resampled = resample_candles(candles, 5)
    assert len(resampled) == 3
    assert resampled[0].open == candles[0].open
    assert resampled[0].close == candles[4].close
    assert resampled[0].high == max(c.high for c in candles[:5])
    assert candles[0].ts % 300 == 0
