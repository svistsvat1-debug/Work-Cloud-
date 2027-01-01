from __future__ import annotations

from trading_bot.analysis.filters import analyze_pair
from trading_bot.learning.outcomes import evaluate_direction
from trading_bot.models import PairSeries


def backtest_series(
    series: PairSeries,
    expiration_min: int = 5,
    min_score: float = 55.0,
    warmup: int = 120,
) -> dict[str, float | int]:
    wins = losses = draws = skips = 0
    candles = series.candles_1m
    last_index = len(candles) - expiration_min - 1
    for i in range(warmup, max(warmup, last_index)):
        window = PairSeries(symbol=series.symbol, source=series.source, candles_1m=candles[: i + 1])
        candidate = analyze_pair(window)
        if candidate is None or candidate.score < min_score:
            skips += 1
            continue
        entry = candles[i].close
        exit_price = candles[i + expiration_min].close
        status = evaluate_direction(candidate.direction, entry, exit_price)
        if status == "win":
            wins += 1
        elif status == "loss":
            losses += 1
        else:
            draws += 1
    decided = wins + losses
    return {
        "symbol": series.symbol,
        "wins": wins,
        "losses": losses,
        "draws": draws,
        "skips": skips,
        "trades": decided + draws,
        "winrate": round((wins / decided * 100) if decided else 0.0, 1),
    }


def backtest_universe(series_list: list[PairSeries], **kwargs) -> dict:
    rows = [backtest_series(series, **kwargs) for series in series_list]
    wins = sum(int(row["wins"]) for row in rows)
    losses = sum(int(row["losses"]) for row in rows)
    decided = wins + losses
    return {
        "pairs": rows,
        "wins": wins,
        "losses": losses,
        "winrate": round((wins / decided * 100) if decided else 0.0, 1),
    }
