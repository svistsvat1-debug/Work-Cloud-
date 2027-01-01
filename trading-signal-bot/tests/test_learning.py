from datetime import datetime, timedelta, timezone
from pathlib import Path

from trading_bot.learning.journal import SignalJournal
from trading_bot.learning.outcomes import evaluate_direction
from trading_bot.models import Candidate, Signal


def test_evaluate_direction() -> None:
    assert evaluate_direction("CALL", 1.0, 1.1) == "win"
    assert evaluate_direction("PUT", 1.0, 1.1) == "loss"
    assert evaluate_direction("CALL", 1.0, 1.0) == "draw"


def test_journal_logs_and_updates_pattern_weight(tmp_path: Path) -> None:
    journal = SignalJournal(tmp_path / "signals.db")
    candidate = Candidate(
        symbol="EURUSD",
        direction="CALL",
        score=70,
        expiration_min=5,
        reasons=["ok"],
        patterns=["hammer"],
        metrics={},
        last_price=1.1,
        source="test",
    )
    signal = Signal(
        symbol="EURUSD",
        direction="CALL",
        expiration_min=5,
        confidence=70,
        rationale=["ok"],
        skip=False,
        candidates=[candidate],
        entry_price=1.1,
        created_at=datetime.now(timezone.utc) - timedelta(minutes=6),
    )
    signal_id = journal.log_signal(signal, chat_id=1)
    due = journal.due_for_settlement()
    assert due and due[0]["id"] == signal_id
    journal.settle(signal_id, "win", 1.2)
    weights = journal.pattern_weights()
    assert weights["hammer"] > 1.0
    stats = journal.stats()
    assert stats["wins"] == 1
