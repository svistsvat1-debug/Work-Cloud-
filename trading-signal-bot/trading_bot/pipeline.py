from __future__ import annotations

import logging

from trading_bot.analysis.filters import rank_candidates
from trading_bot.config import Settings
from trading_bot.learning.journal import SignalJournal
from trading_bot.llm.fallback import signal_from_rules
from trading_bot.llm.gemini import GeminiClient
from trading_bot.models import Signal
from trading_bot.quotes.service import QuoteService
from trading_bot.rag.store import KnowledgeBase

logger = logging.getLogger(__name__)


class SignalPipeline:
    def __init__(
        self,
        settings: Settings,
        quotes: QuoteService,
        knowledge: KnowledgeBase,
        journal: SignalJournal,
        gemini: GeminiClient,
    ) -> None:
        self.settings = settings
        self.quotes = quotes
        self.knowledge = knowledge
        self.journal = journal
        self.gemini = gemini

    async def generate(self, chat_id: int | None = None) -> Signal:
        series = await self.quotes.snapshot()
        if self.quotes.active_source == "pocket_option" and not any(item.higher_tf for item in series):
            await self.quotes.wait_higher_timeframes(20)
            series = await self.quotes.snapshot()
        if self.settings.quote_source.lower().strip() == "pocket" and (
            self.quotes.active_source != "pocket_option" or not series
        ):
            signal = signal_from_rules([], [])
            signal.skip = True
            signal.skip_reason = "Немає прямих котирувань Pocket Option."
            signal.rationale = [signal.skip_reason]
            self.journal.log_signal(signal, chat_id=chat_id)
            return signal
        if self.quotes.active_source == "synthetic":
            signal = signal_from_rules(
                [],
                [],
                reason="",
            )
            signal.skip = True
            signal.skip_reason = "Живі котирування недоступні, сигнал на синтетичних даних не видається."
            signal.rationale = [signal.skip_reason]
            self.journal.log_signal(signal, chat_id=chat_id)
            return signal
        weights = self.journal.pattern_weights()
        candidates = rank_candidates(
            series,
            min_score=self.settings.min_candidate_score,
            limit=7,
            pattern_weights=weights,
        )
        query = _rag_query(candidates)
        knowledge = _analysis_memory(self.knowledge.search(query, k=8))
        signal: Signal
        if not candidates:
            signal = signal_from_rules([], knowledge)
        elif self.gemini.enabled:
            try:
                signal = await self.gemini.choose_signal(candidates, knowledge)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Gemini failed, falling back to rules: %s", exc)
                signal = signal_from_rules(
                    candidates,
                    knowledge,
                    reason="Gemini зараз недоступний, використано кодовий відбір.",
                )
        else:
            signal = signal_from_rules(
                candidates,
                knowledge,
                reason="Ключ Gemini не задано, використано кодовий відбір.",
            )
        self.journal.log_signal(signal, chat_id=chat_id)
        return signal


def _analysis_memory(hits: list[str]) -> list[str]:
    useful = []
    markers = ("тренд", "свіч", "експірац", "структур", "підтрим", "опір", "патерн", "відкат", "рівн")
    for hit in hits:
        text = hit.lower()
        if any(marker in text for marker in markers):
            useful.append(hit)
    return useful or hits


def _rag_query(candidates) -> str:
    if not candidates:
        return "коли краще не торгувати немає сетапу ризик менеджмент"
    parts = ["мультитаймфрейм тренд підтримка опір свічковий патерн структура відкат експірація ймовірність"]
    for item in candidates[:5]:
        parts.append(item.symbol)
        parts.append("вище" if item.direction == "CALL" else "нижче")
        parts.extend(item.patterns)
        parts.append(str(item.metrics.get("trend_15m", "")))
        parts.append(str(item.metrics.get("patterns", "")))
    return " ".join(parts)
