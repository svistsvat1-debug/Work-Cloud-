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
        self._refresh_lock = asyncio.Lock()
        self._skip_until: dict[str, float] = {}
        self._htf_task: asyncio.Task[None] | None = None
        self.active_source = "none"
        self.last_error = ""

    async def start(self, wait: bool = True) -> None:
        self._http = httpx.AsyncClient(follow_redirects=True)
        await self._restore_archive()
        if wait:
            await self.refresh()
            self._task = asyncio.create_task(self._loop())
            return
        self._task = asyncio.create_task(self._loop(immediate=True))

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
        if self._htf_task:
            self._htf_task.cancel()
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

    def start_higher_timeframes(self) -> None:
        if self._htf_task is None or self._htf_task.done():
            self._htf_task = asyncio.create_task(self._refresh_higher_timeframes())

    async def wait_higher_timeframes(self, timeout: float = 20) -> None:
        self.start_higher_timeframes()
        if self._htf_task is None:
            return
        try:
            await asyncio.wait_for(asyncio.shield(self._htf_task), timeout=timeout)
        except asyncio.TimeoutError:
            return

    async def refresh(self) -> None:
        async with self._refresh_lock:
            await self._refresh_unlocked()

    async def refresh_symbols(self, symbols: list[str]) -> None:
        if self.settings.quote_source.lower().strip() != "pocket" or self._po is None:
            return
        for symbol in dict.fromkeys(symbol for symbol in symbols if symbol):
            try:
                await self._store_pocket_symbol(symbol, fill_history=False)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Pocket Option price refresh failed for %s: %s", symbol, exc)

    async def _refresh_unlocked(self) -> None:
        source = self.settings.quote_source.lower().strip() or "auto"
        try:
            if source == "synthetic":
                await self._load_synthetic()
                return
            if source == "pocket":
                loaded = await self._load_pocket()
                if not loaded:
                    cached = await self.store.snapshot()
                    if cached:
                        logger.error(
                            "Pocket Option refresh failed, keeping %s cached pairs: %s",
                            len(cached),
                            self.last_error,
                        )
                        return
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
                cached = await self.store.snapshot()
                if not cached:
                    await self.store.clear()
                    self.active_source = "pocket_unavailable"
                logger.exception("Pocket Option quote refresh failed")
                return
            logger.exception("Quote refresh failed, using synthetic fallback")
            await self._load_synthetic()

    async def _loop(self, immediate: bool = False) -> None:
        try:
            if immediate:
                await self.refresh()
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
            if self._po is None or self._po._closed or self._po._ws is None:
                if self._po is not None:
                    await self._po.close()
                self._po = PocketOptionQuotes(
                    self.settings.pocket_option_ssid,
                    demo=self.settings.pocket_option_demo,
                )
                await self._po.connect()
            await self._po.wait_assets()
            symbols = self._po.ranked_symbols() or POCKET_PAIRS
            loaded = 0
            now = asyncio.get_running_loop().time()
            for asset in symbols:
                if self._skip_until.get(asset, 0) > now:
                    cached = await asyncio.to_thread(
                        self.archive.load_series, asset, self.settings.candle_limit
                    )
                    if cached and cached.source == "pocket_option" and len(cached.candles_1m) >= 80:
                        await self.store.upsert(cached)
                        loaded += 1
                    continue
                if await self._store_pocket_symbol(asset, fill_history=True):
                    loaded += 1
                    self._skip_until.pop(asset, None)
                elif asset in self._po.timed_out:
                    self._skip_until[asset] = now + 600
            if loaded:
                self.active_source = "pocket_option"
                self.last_error = ""
                logger.info("Loaded Pocket Option quotes for %s pairs", loaded)
                self.start_higher_timeframes()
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

    async def _store_pocket_symbol(self, asset: str, fill_history: bool) -> bool:
        if self._po is None:
            return False
        cached = await asyncio.to_thread(self.archive.load_series, asset, self.settings.candle_limit)
        warm = bool(cached and cached.source == "pocket_option" and len(cached.candles_1m) >= 80)
        candles = await self._po.get_candles(
            asset,
            period=60,
            fill_history=fill_history and not warm,
        )
        if warm and cached is not None:
            candles = self.store.merge_candles(cached.candles_1m, candles)
        if len(candles) < 80:
            return False
        meta = self._po.assets.get(asset) or {}
        payout = float(meta["payout"]) if meta.get("payout") is not None else None
        if payout is None and cached is not None:
            payout = cached.payout
        series = PairSeries(
            symbol=asset,
            source="pocket_option",
            candles_1m=candles[-self.settings.candle_limit :],
            payout=payout,
        )
        await self.store.upsert(series)
        await asyncio.to_thread(
            self.archive.save_series,
            series,
            max(self.settings.candle_limit, 1000),
        )
        return True

    async def _restore_archive(self) -> None:
        restored = 0
        symbols = await asyncio.to_thread(self.archive.list_symbols)
        if not symbols:
            symbols = list(POCKET_LIVE_FX) + POCKET_PAIRS
        for symbol in symbols:
            series = await asyncio.to_thread(
                self.archive.load_series, symbol, self.settings.candle_limit
            )
            if not series or len(series.candles_1m) < 80:
                continue
            if self.settings.quote_source.lower().strip() == "pocket" and series.source != "pocket_option":
                continue
            await self.store.upsert(series)
            restored += 1
        if restored:
            if self.settings.quote_source.lower().strip() == "pocket":
                self.active_source = "pocket_option"
            logger.info("Restored %s pairs from candle archive", restored)

    async def _refresh_higher_timeframes(self) -> None:
        periods = (("30m", 1800), ("1h", 3600), ("4h", 14400), ("1d", 86400))
        try:
            while self._po is None or self._po._ws is None:
                await asyncio.sleep(1)
            symbols = self._po.ranked_symbols()
            if not symbols:
                symbols = [series.symbol for series in await self.store.snapshot()]
            loaded = 0
            for symbol in symbols:
                frames: dict[str, list] = {}
                for name, period in periods:
                    try:
                        candles = await self._po.get_candles(symbol, period=period, timeout=5, fill_history=False)
                    except Exception as exc:  # noqa: BLE001
                        logger.warning("Higher timeframe %s failed for %s: %s", name, symbol, exc)
                        candles = []
                    if len(candles) >= 22:
                        frames[name] = candles
                if not frames:
                    continue
                current = await self.store.get(symbol)
                if current is None:
                    continue
                current.higher_tf = frames
                await self.store.upsert(current)
                loaded += 1
            logger.info("Loaded higher timeframes for %s pairs", loaded)
        except asyncio.CancelledError:
            return


def synthetic_pair(symbol: str = "EURUSD", count: int = 500) -> PairSeries:
    return generate_series(symbol, count=count, seed=7)
