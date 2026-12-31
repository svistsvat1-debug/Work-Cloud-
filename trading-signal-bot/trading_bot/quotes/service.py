from __future__ import annotations

import asyncio
import logging

import httpx

from trading_bot.config import Settings
from trading_bot.models import PairSeries
from trading_bot.quotes.coinbase import fetch_coinbase_candles
from trading_bot.quotes.persist import CandleArchive
from trading_bot.quotes.pocket_option import PocketOptionQuotes
from trading_bot.quotes.store import CandleStore
from trading_bot.quotes.synthetic import generate_series, generate_universe
from trading_bot.quotes.tradingview import fetch_tradingview_candles
from trading_bot.quotes.universe import POCKET_LIVE_FX, POCKET_PAIRS, PUBLIC_PAIRS
from trading_bot.quotes.yahoo import fetch_yahoo_candles

logger = logging.getLogger(__name__)


class QuoteService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.store = CandleStore(maxlen=max(settings.candle_limit, 500))
        self.archive = CandleArchive(settings.data_dir / "candles.db")
        self._http: httpx.AsyncClient | None = None
        self._po: PocketOptionQuotes | None = None
        self._task: asyncio.Task[None] | None = None
        self.active_source = "none"
        self.last_error = ""

    async def start(self) -> None:
        self._http = httpx.AsyncClient(follow_redirects=True)
        await self._restore_archive()
        await self.refresh()
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
        if self._po:
            await self._po.close()
        if self._http:
            await self._http.aclose()

    async def snapshot(self) -> list[PairSeries]:
        series = await self.store.snapshot()
        if series:
            return series
        await self.refresh()
        return await self.store.snapshot()

    async def refresh(self) -> None:
        source = self.settings.quote_source.lower().strip() or "auto"
        try:
            if source == "synthetic":
                await self._load_synthetic()
                return
            if source == "pocket":
                loaded = await self._load_pocket()
                if not loaded:
                    await self.store.clear()
                    self.active_source = "pocket_unavailable"
                    logger.error("Pocket Option quotes unavailable: %s", self.last_error)
                return
            if source in {"auto", "pocket"} and self.settings.pocket_option_ssid:
                loaded = await self._load_pocket()
                if loaded:
                    return
            if source in {"auto", "tradingview", "yahoo"}:
                loaded = await self._load_tradingview()
                if loaded:
                    return
                if source == "tradingview":
                    raise RuntimeError(self.last_error or "TradingView quotes unavailable")
            if source in {"auto", "yahoo"}:
                loaded = await self._load_public()
                if loaded:
                    return
            await self._load_synthetic()
        except Exception as exc:  # noqa: BLE001
            self.last_error = str(exc)
            if source == "pocket":
                await self.store.clear()
                self.active_source = "pocket_unavailable"
                logger.exception("Pocket Option quote refresh failed")
                return
            logger.exception("Quote refresh failed, using synthetic fallback")
            await self._load_synthetic()

    async def _loop(self) -> None:
        try:
            while True:
                await asyncio.sleep(max(15, self.settings.quote_refresh_seconds))
                await self.refresh()
        except asyncio.CancelledError:
            return

    async def _load_synthetic(self) -> None:
        for series in generate_universe(self.settings.candle_limit):
            await self.store.upsert(series)
        self.active_source = "synthetic"
        logger.warning("Using synthetic candles; live quotes are unavailable")

    async def _load_tradingview(self) -> bool:
        loaded = 0
        semaphore = asyncio.Semaphore(4)

        async def load_one(symbol: str, tv_symbol: str) -> None:
            nonlocal loaded
            async with semaphore:
                try:
                    candles = await fetch_tradingview_candles(
                        tv_symbol,
                        bars=self.settings.candle_limit,
                    )
                except Exception as exc:  # noqa: BLE001
                    logger.warning("TradingView candles failed for %s: %s", symbol, exc)
                    return
                if len(candles) < 80:
                    logger.warning("TradingView returned too few candles for %s", symbol)
                    return
                series = PairSeries(symbol=symbol, source="tradingview", candles_1m=candles)
                await self.store.upsert(series)
                self.archive.save_series(series, keep=max(self.settings.candle_limit, 1000))
                loaded += 1

        await asyncio.gather(
            *(load_one(symbol, tv_symbol) for symbol, tv_symbol in POCKET_LIVE_FX.items())
        )
        if loaded:
            self.active_source = "tradingview"
            self.last_error = ""
            logger.info("Loaded TradingView quotes for %s pairs", loaded)
            return True
        self.last_error = "TradingView returned no usable pairs"
        return False

    async def _load_public(self) -> bool:
        assert self._http is not None
        loaded = 0
        for symbol, meta in PUBLIC_PAIRS.items():
            candles = []
            try:
                candles = await fetch_yahoo_candles(
                    self._http,
                    meta["yahoo"],
                    limit=self.settings.candle_limit,
                )
            except Exception as exc:  # noqa: BLE001
                logger.warning("Yahoo candles failed for %s: %s", symbol, exc)
            if len(candles) < 80 and meta.get("coinbase"):
                try:
                    candles = await fetch_coinbase_candles(
                        self._http,
                        meta["coinbase"],
                        limit=self.settings.candle_limit,
                    )
                except Exception as exc:  # noqa: BLE001
                    logger.warning("Coinbase candles failed for %s: %s", symbol, exc)
            if len(candles) >= 80:
                series = PairSeries(symbol=symbol, source="public", candles_1m=candles)
                await self.store.upsert(series)
                self.archive.save_series(series, keep=max(self.settings.candle_limit, 1000))
                loaded += 1
        if loaded:
            self.active_source = "public"
            self.last_error = ""
            logger.info("Loaded public quotes for %s pairs", loaded)
            return True
        return False

    async def _load_pocket(self) -> bool:
        try:
            if self._po is None:
                self._po = PocketOptionQuotes(
                    self.settings.pocket_option_ssid,
                    demo=self.settings.pocket_option_demo,
                )
                await self._po.connect()
            await self._po.wait_assets()
            symbols = self._po.ranked_symbols() or POCKET_PAIRS
            loaded = 0
            for asset in symbols:
                candles = await self._po.get_candles(asset, period=60)
                if len(candles) < 80:
                    cached = self.archive.load_series(asset, self.settings.candle_limit)
                    if (
                        cached
                        and cached.source == "pocket_option"
                        and len(cached.candles_1m) >= 80
                    ):
                        candles = cached.candles_1m
                if len(candles) >= 80:
                    meta = self._po.assets.get(asset) or {}
                    series = PairSeries(
                        symbol=asset,
                        source="pocket_option",
                        candles_1m=candles[-self.settings.candle_limit :],
                        payout=float(meta["payout"]) if meta.get("payout") is not None else None,
                    )
                    await self.store.upsert(series)
                    self.archive.save_series(series, keep=max(self.settings.candle_limit, 1000))
                    loaded += 1
            if loaded:
                self.active_source = "pocket_option"
                self.last_error = ""
                logger.info("Loaded Pocket Option quotes for %s pairs", loaded)
                return True
            self.last_error = "Pocket Option returned too few candles"
            return False
        except Exception as exc:  # noqa: BLE001
            self.last_error = str(exc)
            logger.warning("Pocket Option quotes failed: %s", exc)
            if self._po:
                await self._po.close()
                self._po = None
            return False


    async def _restore_archive(self) -> None:
        restored = 0
        for symbol in list(POCKET_LIVE_FX) + POCKET_PAIRS:
            series = self.archive.load_series(symbol, self.settings.candle_limit)
            if not series or len(series.candles_1m) < 80:
                continue
            if self.settings.quote_source.lower().strip() == "pocket" and series.source != "pocket_option":
                continue
            await self.store.upsert(series)
            restored += 1
        if restored:
            logger.info("Restored %s pairs from candle archive", restored)


def synthetic_pair(symbol: str = "EURUSD", count: int = 500) -> PairSeries:
    return generate_series(symbol, count=count, seed=7)
