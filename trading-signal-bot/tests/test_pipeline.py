from pathlib import Path

import pytest

from trading_bot.config import Settings
from trading_bot.learning.journal import SignalJournal
from trading_bot.llm.gemini import GeminiClient
from trading_bot.pipeline import SignalPipeline
from trading_bot.quotes.service import QuoteService
from trading_bot.rag.store import KnowledgeBase


@pytest.mark.asyncio
async def test_pipeline_generates_signal_without_gemini(tmp_path: Path) -> None:
    knowledge_src = Path(__file__).resolve().parents[1] / "knowledge"
    settings = Settings(
        quote_source="synthetic",
        gemini_api_key="",
        data_dir=tmp_path / "data",
        knowledge_dir=knowledge_src,
        min_candidate_score=20,
        candle_limit=240,
    )
    settings.ensure_dirs()
    quotes = QuoteService(settings)
    knowledge = KnowledgeBase(settings.knowledge_dir)
    knowledge.load()
    journal = SignalJournal(settings.db_path)
    pipeline = SignalPipeline(settings, quotes, knowledge, journal, GeminiClient("", "gemini-3.5-flash-lite"))
    await quotes.refresh()
    signal = await pipeline.generate()
    assert signal.engine == "rules"
    assert journal.history(1)
    if not signal.skip:
        assert signal.symbol
        assert signal.direction in {"CALL", "PUT"}
        assert signal.telegram_html().startswith("<b>Торговий сигнал</b>")
