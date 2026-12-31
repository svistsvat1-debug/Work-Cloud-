from pathlib import Path

from trading_bot.models import PairSeries
from trading_bot.quotes.persist import CandleArchive
from tests.conftest import make_trend_candles


def test_candle_archive_roundtrip(tmp_path: Path) -> None:
    archive = CandleArchive(tmp_path / "candles.db")
    series = PairSeries(symbol="EURUSD", source="test", candles_1m=make_trend_candles(90))
    archive.save_series(series)
    loaded = archive.load_series("EURUSD", limit=90)
    assert loaded is not None
    assert len(loaded.candles_1m) == 90
    assert loaded.candles_1m[-1].close == series.candles_1m[-1].close
    assert archive.list_symbols() == ["EURUSD"]
