from __future__ import annotations

from trading_bot.learning.journal import SignalJournal
from trading_bot.quotes.service import QuoteService


def evaluate_direction(direction: str, entry: float, exit_price: float) -> str:
    if abs(exit_price - entry) <= max(abs(entry) * 1e-8, 1e-10):
        return "draw"
    went_up = exit_price > entry
    if direction == "CALL":
        return "win" if went_up else "loss"
    return "win" if not went_up else "loss"


async def settle_due_signals(journal: SignalJournal, quotes: QuoteService) -> list[dict]:
    settled: list[dict] = []
    due = journal.due_for_settlement()
    if not due:
        return settled
    await quotes.refresh_symbols([str(row["symbol"]) for row in due if row["symbol"]])
    for row in due:
        symbol = row["symbol"]
        entry = row["entry_price"]
        direction = row["direction"]
        if not symbol or entry is None or not direction:
            continue
        series = await quotes.store.get(symbol)
        if series is None or series.last_price is None:
            continue
        status = evaluate_direction(direction, float(entry), float(series.last_price))
        journal.settle(int(row["id"]), status, float(series.last_price))
        settled.append(
            {
                "id": int(row["id"]),
                "symbol": symbol,
                "direction": direction,
                "status": status,
                "entry": float(entry),
                "exit": float(series.last_price),
                "chat_id": row["chat_id"],
            }
        )
    return settled
