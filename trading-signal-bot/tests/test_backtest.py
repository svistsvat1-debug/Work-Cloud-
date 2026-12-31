from trading_bot.backtest import backtest_series
from trading_bot.models import PairSeries
from tests.conftest import make_trend_candles


def test_backtest_runs_without_lookahead_crash() -> None:
    series = PairSeries(symbol="EURUSD", source="test", candles_1m=make_trend_candles(260))
    report = backtest_series(series, expiration_min=5, min_score=40, warmup=120)
    assert report["trades"] + report["skips"] > 0
    assert 0 <= report["winrate"] <= 100
