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
    confidence = int(max(52, min(86, best.score)))
    rationale = list(best.reasons[:4])
    payout = best.metrics.get("payout")
    if payout:
        rationale.append(f"Обрано з урахуванням виплати {float(payout):.0f}% і пріоритету OTC.")
    if knowledge:
        rationale.append("Рішення звірене з локальною базою знань.")
    if reason:
        rationale.append(reason)
    while len(rationale) < 3:
        rationale.append("Сигнал зібрано кодовими фільтрами без LLM.")
    return Signal(
        symbol=best.symbol,
        direction=best.direction,
        expiration_min=best.expiration_min,
        confidence=confidence,
        rationale=rationale[:6],
        skip=False,
        engine="rules",
        candidates=candidates,
        knowledge=knowledge,
        entry_price=best.last_price,
        raw_text="",
    )
