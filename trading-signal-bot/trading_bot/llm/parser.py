from __future__ import annotations

import re

from trading_bot.models import Candidate, Signal

PAIR_RE = re.compile(r"Пара:\s*(.+)", re.IGNORECASE)
DIR_RE = re.compile(r"Напрямок:\s*(.+)", re.IGNORECASE)
EXP_RE = re.compile(r"Експирація:\s*(\d+)", re.IGNORECASE)
CONF_RE = re.compile(r"Впевненість:\s*(\d+)", re.IGNORECASE)


def parse_llm_signal(text: str, candidates: list[Candidate], knowledge: list[str]) -> Signal:
    pair = _first(PAIR_RE, text)
    direction_raw = _first(DIR_RE, text)
    expiration_raw = _first(EXP_RE, text)
    confidence_raw = _first(CONF_RE, text)
    rationale = _rationale(text)

    skip = False
    skip_reason = ""
    symbol = None
    direction = None
    expiration = None
    confidence = int(confidence_raw) if confidence_raw and confidence_raw.isdigit() else 0

    if not pair or pair.strip().upper() in {"НЕМАЄ", "NONE", "-", "—"}:
        skip = True
        skip_reason = rationale[0] if rationale else "Модель не бачить сильної ситуації."
    else:
        symbol = _match_symbol(pair, candidates)
        direction = _parse_direction(direction_raw or "")
        expiration = int(expiration_raw) if expiration_raw and expiration_raw.isdigit() else None
        if symbol is None or direction is None:
            skip = True
            skip_reason = "Відповідь моделі не вдалося зіставити з кандидатами."

    chosen = next((c for c in candidates if c.symbol == symbol), None)
    return Signal(
        symbol=symbol,
        direction=direction,  # type: ignore[arg-type]
        expiration_min=expiration or (chosen.expiration_min if chosen else None),
        confidence=max(0, min(confidence, 90)),
        rationale=rationale or (chosen.reasons if chosen else []),
        skip=skip,
        skip_reason=skip_reason,
        raw_text=text,
        engine="gemini",
        candidates=candidates,
        knowledge=knowledge,
        entry_price=chosen.last_price if chosen else None,
    )


def _first(pattern: re.Pattern[str], text: str) -> str | None:
    match = pattern.search(text)
    return match.group(1).strip() if match else None


def _rationale(text: str) -> list[str]:
    lines = []
    capture = False
    for raw in text.splitlines():
        line = raw.strip()
        if line.lower().startswith("обґрунтування") or line.lower().startswith("обоснование"):
            capture = True
            continue
        if capture and line.startswith("-"):
            lines.append(line.lstrip("- ").strip())
    return lines[:6]


def _parse_direction(value: str) -> str | None:
    lowered = value.lower()
    if "вище" in lowered or "выше" in lowered or "call" in lowered or "up" in lowered:
        return "CALL"
    if "нижче" in lowered or "ниже" in lowered or "put" in lowered or "down" in lowered:
        return "PUT"
    return None


def _match_symbol(pair: str, candidates: list[Candidate]) -> str | None:
    compact = re.sub(r"[^A-Za-z0-9_]", "", pair).upper()
    for candidate in candidates:
        cand = re.sub(r"[^A-Za-z0-9_]", "", candidate.symbol).upper()
        if compact == cand or compact in cand or cand in compact:
            return candidate.symbol
    aliases = {
        "EURUSD": "EURUSD",
        "GBPUSD": "GBPUSD",
        "USDJPY": "USDJPY",
        "BTCUSD": "BTCUSD",
        "ETHUSD": "ETHUSD",
    }
    for candidate in candidates:
        base = candidate.symbol.replace("_otc", "").upper()
        if compact.replace("_OTC", "") == base or aliases.get(compact) == base:
            return candidate.symbol
    return candidates[0].symbol if len(candidates) == 1 else None
