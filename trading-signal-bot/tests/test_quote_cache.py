from pathlib import Path

import pytest

from trading_bot.config import Settings
from trading_bot.models import PairSeries
from trading_bot.quotes.service import QuoteService
from tests.conftest import make_trend_candles


@pytest.mark.asyncio
async def test_failed_pocket_refresh_keeps_cached_pairs(tmp_path: Path) -> None:
    settings = Settings(
        quote_source="pocket",
        data_dir=tmp_path / "data",
        knowledge_dir=tmp_path / "knowledge",
        candle_limit=120,
    )
    settings.ensure_dirs()
    quotes = QuoteService(settings)
    series = PairSeries(
        symbol="EURUSD_otc",
        source="pocket_option",
        candles_1m=make_trend_candles(90),
        payout=92,
    )
    await quotes.store.upsert(series)
    quotes.active_source = "pocket_option"

    async def fail_load() -> bool:
        quotes.last_error = "timeout"
        return False

    quotes._load_pocket = fail_load  # type: ignore[method-assign]
    await quotes.refresh()
    cached = await quotes.store.snapshot()
    assert len(cached) == 1
    assert cached[0].symbol == "EURUSD_otc"
    assert quotes.active_source == "pocket_option"
