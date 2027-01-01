from __future__ import annotations

from trading_bot.models import Candidate, Signal


def signal_from_rules(candidates: list[Candidate], knowledge: list[str], reason: str = "") -> Signal:
    if not candidates:
        return Signal(
            symbol=None,
            direction=None,
            expiration_min=None,
            confidence=0,
            rationale=["Жодна пара не пройшла жорсткі фільтри."],
            skip=True,
            skip_reason="Зараз краще не торгувати: немає сильного сетапу.",
            engine="rules",
            candidates=candidates,
            knowledge=knowledge,
        )
    best = candidates[0]
    confidence = int(max(52, min(95, best.score)))
    rationale = list(best.reasons[:7])
    payout = best.metrics.get("payout")
    if payout:
        rationale.append(
            f"Серед пар з достатньою впевненістю обрано цю: впевненість вища, далі більша виплата {float(payout):.0f}%."
        )
    if knowledge:
        note = knowledge[0].split("] ", 1)[-1].replace("\n", " ").strip()
        rationale.append("Пам'ять аналізу: " + note[:180])
    if reason:
        rationale.append(reason)
    while len(rationale) < 3:
        rationale.append("Сигнал зібрано кодовими фільтрами без LLM.")
    return Signal(
        symbol=best.symbol,
        direction=best.direction,
        expiration_min=best.expiration_min,
        confidence=confidence,
        rationale=rationale[:10],
        skip=False,
        engine="rules",
        candidates=candidates,
        knowledge=knowledge,
        entry_price=best.last_price,
        raw_text="",
    )
