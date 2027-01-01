from trading_bot.llm.parser import parse_llm_signal
from trading_bot.models import Candidate


def _candidate() -> Candidate:
    return Candidate(
        symbol="EURUSD",
        direction="CALL",
        score=70,
        expiration_min=5,
        reasons=["trend"],
        patterns=["bullish_engulfing"],
        metrics={"trend_15m": "up"},
        last_price=1.1,
        source="test",
    )


def test_parse_structured_signal() -> None:
    text = """
Пара: EUR/USD
Напрямок: Вище
Експирація: 5 хвилин
Впевненість: 74%
Обґрунтування:
- тренд 15m вгору
- ціна біля підтримки
- бичаче поглинання
"""
    signal = parse_llm_signal(text, [_candidate()], ["note"])
    assert signal.skip is False
    assert signal.symbol == "EURUSD"
    assert signal.direction == "CALL"
    assert signal.expiration_min == 5
    assert signal.confidence == 74
    assert len(signal.rationale) == 3


def test_parse_skip_signal() -> None:
    text = """
Пара: НЕМАЄ
Напрямок: —
Експирація: 0 хвилин
Впевненість: 0%
Обґрунтування:
- немає узгодженого тренду
"""
    signal = parse_llm_signal(text, [_candidate()], [])
    assert signal.skip is True
