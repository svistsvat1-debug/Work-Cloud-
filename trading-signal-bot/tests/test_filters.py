from trading_bot.analysis.filters import analyze_pair, rank_candidates
from trading_bot.models import PairSeries
from tests.conftest import make_trend_candles


def test_uptrend_prefers_call() -> None:
    series = PairSeries(symbol="EURUSD", source="test", candles_1m=make_trend_candles(bullish=True))
    candidate = analyze_pair(series)
    assert candidate is not None
    assert candidate.direction == "CALL"
    assert candidate.score >= 55


def test_rank_returns_limited_sorted_list() -> None:
    universe = [
        PairSeries(symbol="EURUSD", source="test", candles_1m=make_trend_candles(bullish=True)),
        PairSeries(symbol="GBPUSD", source="test", candles_1m=make_trend_candles(start=1.25, bullish=False)),
        PairSeries(symbol="USDJPY", source="test", candles_1m=make_trend_candles(start=150.0, step=0.02, bullish=True)),
    ]
    ranked = rank_candidates(universe, min_score=20, limit=2)
    assert 1 <= len(ranked) <= 2
    if len(ranked) == 2:
        assert ranked[0].score >= ranked[1].score


def test_rank_prefers_otc_and_higher_payout() -> None:
    candles = make_trend_candles(bullish=True)
    universe = [
        PairSeries(symbol="EURUSD", source="test", candles_1m=candles, payout=92),
        PairSeries(symbol="EURUSD_otc", source="test", candles_1m=candles, payout=80),
        PairSeries(symbol="GBPUSD_otc", source="test", candles_1m=candles, payout=92),
    ]
    ranked = rank_candidates(universe, min_score=20, limit=3)
    assert ranked
    assert ranked[0].symbol == "GBPUSD_otc"
    assert ranked[0].metrics["payout"] == 92
