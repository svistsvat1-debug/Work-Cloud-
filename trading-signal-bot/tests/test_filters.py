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


def test_rank_prefers_confidence_then_higher_payout() -> None:
    candles = make_trend_candles(bullish=True)
    universe = [
        PairSeries(symbol="EURUSD", source="test", candles_1m=candles, payout=92),
        PairSeries(symbol="EURUSD_otc", source="test", candles_1m=candles, payout=80),
        PairSeries(symbol="GBPUSD_otc", source="test", candles_1m=candles, payout=92),
    ]
    ranked = rank_candidates(universe, min_score=20, limit=3)
    assert ranked
    assert ranked[0].score >= ranked[-1].score
    top_score = ranked[0].score
    same = [item for item in ranked if item.score == top_score]
    assert same[0].metrics["payout"] >= same[-1].metrics["payout"]
    assert ranked[0].metrics["payout"] == 92
    assert all(item.metrics["payout"] >= 70 for item in ranked)


def test_higher_confidence_beats_higher_payout() -> None:
    strong = make_trend_candles(bullish=True)
    weak = make_trend_candles(bullish=True, step=0.00004)
    universe = [
        PairSeries(symbol="HIGHPAY", source="test", candles_1m=weak, payout=92),
        PairSeries(symbol="HIGHCONF", source="test", candles_1m=strong, payout=85),
    ]
    ranked = rank_candidates(universe, min_score=20, limit=2)
    assert ranked
    assert ranked[0].symbol == "HIGHCONF"
    assert ranked[0].score > ranked[-1].score or len(ranked) == 1


def test_analysis_reads_timeframes_from_day_to_minute() -> None:
    candles = make_trend_candles(n=1600, bullish=True)
    series = PairSeries(
        symbol="EURUSD_otc",
        source="test",
        candles_1m=candles,
        payout=90,
        higher_tf={
            "1d": make_trend_candles(n=40, bullish=True, step=0.01),
            "4h": make_trend_candles(n=40, bullish=True, step=0.004),
            "1h": make_trend_candles(n=40, bullish=True, step=0.002),
            "30m": make_trend_candles(n=40, bullish=True, step=0.001),
        },
    )
    candidate = analyze_pair(series)
    assert candidate is not None
    assert candidate.metrics["timeframes"] == "1d,4h,1h,30m,15m,5m,1m"
    assert any("Експірація" in reason for reason in candidate.reasons)
    assert any("Структура від старшого" in reason for reason in candidate.reasons)
