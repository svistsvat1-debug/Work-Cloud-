from datetime import datetime, timezone

from trading_bot.models import Candidate, Signal


def test_telegram_signal_shows_pair_entry_direction_and_price() -> None:
    candidate = Candidate(
        symbol="EURUSD_otc",
        direction="CALL",
        score=78,
        expiration_min=5,
        reasons=["тренд 15m вгору"],
        patterns=["bullish_engulfing"],
        metrics={"payout": 92, "otc": "yes"},
        last_price=1.08421,
        source="pocket_option",
    )
    signal = Signal(
        symbol="EURUSD_otc",
        direction="CALL",
        expiration_min=5,
        confidence=78,
        rationale=["тренд 15m вгору"],
        skip=False,
        candidates=[candidate],
        entry_price=1.08421,
        created_at=datetime(2026, 12, 31, 22, 47, 5, tzinfo=timezone.utc),
    )
    text = signal.telegram_html()
    assert "Пара: <b>EURUSD_otc</b>" in text
    assert "Час входу: <b>23:47:05</b>" in text
    assert "Експірація: <b>5 хв</b>" in text
    assert "Напрямок: <b>Вище</b>" in text
    assert "Поточна ціна: <b>1.08421</b>" in text
    assert "Виплата: <b>92%</b>" in text
