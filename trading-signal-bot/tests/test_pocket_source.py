from pathlib import Path

import pytest

from trading_bot.config import Settings
from trading_bot.learning.journal import SignalJournal
from trading_bot.llm.gemini import GeminiClient
from trading_bot.pipeline import SignalPipeline
from trading_bot.quotes.service import QuoteService
from trading_bot.rag.store import KnowledgeBase


@pytest.mark.asyncio
async def test_pocket_source_does_not_fall_back_to_tradingview(tmp_path: Path) -> None:
    knowledge_src = Path(__file__).resolve().parents[1] / "knowledge"
    settings = Settings(
        quote_source="pocket",
        pocket_option_ssid="",
        gemini_api_key="",
        data_dir=tmp_path / "data",
        knowledge_dir=knowledge_src,
    )
    settings.ensure_dirs()
    quotes = QuoteService(settings)
    knowledge = KnowledgeBase(settings.knowledge_dir)
    journal = SignalJournal(settings.db_path)
    pipeline = SignalPipeline(settings, quotes, knowledge, journal, GeminiClient("", "gemini-3.5-flash-lite"))
    await quotes.refresh()
    signal = await pipeline.generate()
    assert quotes.active_source == "pocket_unavailable"
    assert signal.skip is True
    assert "Pocket Option" in signal.skip_reason
