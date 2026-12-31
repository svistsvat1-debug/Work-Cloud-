from __future__ import annotations

import logging

import httpx

from trading_bot.llm.parser import parse_llm_signal
from trading_bot.llm.prompt import build_user_prompt
from trading_bot.models import Candidate, Signal

logger = logging.getLogger(__name__)

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"


class GeminiClient:
    def __init__(self, api_key: str, model: str) -> None:
        self.api_key = api_key
        self.model = model

    @property
    def enabled(self) -> bool:
        return bool(self.api_key)

    async def choose_signal(self, candidates: list[Candidate], knowledge: list[str]) -> Signal:
        prompt = build_user_prompt(_format_candidates(candidates), _format_knowledge(knowledge))
        payload = {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.2,
                "maxOutputTokens": 700,
            },
        }
        url = GEMINI_URL.format(model=self.model)
        async with httpx.AsyncClient(timeout=40.0) as client:
            response = await client.post(url, params={"key": self.api_key}, json=payload)
            if response.status_code >= 400:
                raise RuntimeError(f"Gemini HTTP {response.status_code}: {response.text[:300]}")
            data = response.json()
        text = _extract_text(data)
        if not text:
            raise RuntimeError("Gemini returned an empty response")
        return parse_llm_signal(text, candidates, knowledge)


def _extract_text(data: dict) -> str:
    chunks: list[str] = []
    for candidate in data.get("candidates") or []:
        content = candidate.get("content") or {}
        for part in content.get("parts") or []:
            text = part.get("text")
            if text:
                chunks.append(text)
    return "\n".join(chunks).strip()


def _format_candidates(candidates: list[Candidate]) -> str:
    if not candidates:
        return "Кандидатів немає."
    blocks = []
    for item in candidates:
        metrics = ", ".join(f"{k}={v}" for k, v in item.metrics.items())
        reasons = "; ".join(item.reasons)
        direction = "Вище" if item.direction == "CALL" else "Нижче"
        blocks.append(
            f"- {item.symbol}: напрямок фільтра {direction}, score={item.score}, "
            f"виплата {item.metrics.get('payout', 0)}%, OTC={item.metrics.get('otc', 'no')}, "
            f"експирація {item.expiration_min} хв, ціна {item.last_price:.6f}, "
            f"метрики [{metrics}], причини: {reasons}"
        )
    return "\n".join(blocks)


def _format_knowledge(knowledge: list[str]) -> str:
    if not knowledge:
        return "Релевантних фрагментів не знайдено."
    return "\n\n".join(knowledge)
