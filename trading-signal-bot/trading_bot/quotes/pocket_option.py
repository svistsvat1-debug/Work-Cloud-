"""Read-only Pocket Option quote client.

Uses the account owner's own SSID when provided, otherwise a Pocket Option guest demo session.
This module never places orders.
The unofficial websocket protocol can change without notice.
Only regular symbols are requested; OTC names are ignored by the quote service.
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
import ssl
import string
from typing import Any

import websockets

from trading_bot.models import Candle

logger = logging.getLogger(__name__)

DEMO_URLS = [
    "wss://demo-api-eu.po.market/socket.io/?EIO=4&transport=websocket",
    "wss://try-demo-eu.po.market/socket.io/?EIO=4&transport=websocket",
]
REAL_URLS = [
    "wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket",
    "wss://api-sc.po.market/socket.io/?EIO=4&transport=websocket",
    "wss://api-hk.po.market/socket.io/?EIO=4&transport=websocket",
]
HEADERS = {
    "Origin": "https://pocketoption.com",
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
}


class PocketOptionQuotes:
    def __init__(self, ssid: str, demo: bool = True) -> None:
        self.ssid = ssid.strip()
        self.demo = demo
        self._ws: Any = None
        self._reader: asyncio.Task[None] | None = None
        self._pinger: asyncio.Task[None] | None = None
        self._pending: dict[str, asyncio.Future[list[Candle]]] = {}
        self._history_waiters: dict[str, asyncio.Future[list[Candle]]] = {}
        self._auth = asyncio.Event()
        self._assets_ready = asyncio.Event()
        self._request_lock = asyncio.Lock()
        self._closed = False
        self.guest = not self.ssid
        self.assets: dict[str, dict[str, Any]] = {}
        self.timed_out: set[str] = set()

    async def connect(self) -> None:
        self._closed = False
        urls = DEMO_URLS if self.guest or self.demo or _ssid_is_demo(self.ssid) else REAL_URLS
        last_error: Exception | None = None
        ssl_context = ssl.create_default_context()
        for url in urls:
            try:
                self._ws = await _connect_ws(url, ssl_context)
                await self._handshake()
                self._reader = asyncio.create_task(self._read_loop())
                self._pinger = asyncio.create_task(self._ping_loop())
                await asyncio.wait_for(self._auth.wait(), timeout=12)
                logger.info("Pocket Option quotes connected via %s", url)
                return
            except Exception as exc:  # noqa: BLE001
                last_error = exc
                logger.warning("Pocket Option connect failed for %s: %s", url, exc)
                await self.close()
        raise ConnectionError(f"Pocket Option websocket unavailable: {last_error}")

    async def close(self) -> None:
        self._closed = True
        for task in (self._reader, self._pinger):
            if task:
                task.cancel()
        if self._ws is not None:
            try:
                await self._ws.close()
            except Exception:  # noqa: BLE001
                pass
        self._ws = None
        self._auth = asyncio.Event()
        self._assets_ready = asyncio.Event()
        self.assets = {}

    async def get_candles(
        self,
        asset: str,
        period: int = 60,
        timeout: float = 6.0,
        fill_history: bool = True,
    ) -> list[Candle]:
        async with self._request_lock:
            if self._ws is None:
                raise ConnectionError("Pocket Option is not connected")
            key = f"{asset}_{period}"
            loop = asyncio.get_running_loop()
            future: asyncio.Future[list[Candle]] = loop.create_future()
            self._pending[key] = future
            payload = json.dumps(["changeSymbol", {"asset": asset, "period": period}])
            try:
                await self._send(f"42{payload}", timeout=timeout)
                candles = await asyncio.wait_for(future, timeout=timeout)
            except asyncio.TimeoutError:
                logger.warning("Pocket Option candle timeout for %s", asset)
                self.timed_out.add(asset)
                return []
            finally:
                self._pending.pop(key, None)
            self.timed_out.discard(asset)
            if not fill_history:
                return candles
            return await self._fill_history(asset, period, candles, target=500)

    async def _handshake(self) -> None:
        assert self._ws is not None
        initial = await asyncio.wait_for(self._ws.recv(), timeout=10)
        initial_text = _as_text(initial)
        if not (initial_text.startswith("0") and "sid" in initial_text):
            raise ConnectionError(f"Unexpected Pocket Option greeting: {initial_text[:80]}")
        await self._ws.send("40")
        conn = _as_text(await asyncio.wait_for(self._ws.recv(), timeout=10))
        if not conn.startswith("40"):
            raise ConnectionError(f"Unexpected Pocket Option handshake: {conn[:80]}")
        await self._ws.send(_guest_auth() if self.guest else _normalize_ssid(self.ssid))
        deadline = asyncio.get_running_loop().time() + 10
        while asyncio.get_running_loop().time() < deadline:
            try:
                raw = await asyncio.wait_for(self._ws.recv(), timeout=5)
            except asyncio.TimeoutError:
                continue
            await self._handle_message(raw)
            text = _as_text(raw)
            if "NotAuthorized" in text:
                raise ConnectionError("Pocket Option rejected the session")
            if "successauth" in text:
                self._auth.set()
                return
        raise ConnectionError("Pocket Option did not confirm authorization")

    async def _ping_loop(self) -> None:
        try:
            while not self._closed and self._ws is not None:
                await asyncio.sleep(20)
                if self._ws is not None:
                    await self._send('42["ps"]')
        except asyncio.CancelledError:
            return
        except Exception as exc:  # noqa: BLE001
            logger.warning("Pocket Option ping stopped: %s", exc)
            await self.close()

    async def _read_loop(self) -> None:
        assert self._ws is not None
        try:
            async for raw in self._ws:
                await self._handle_message(raw)
        except asyncio.CancelledError:
            return
        except Exception as exc:  # noqa: BLE001
            logger.warning("Pocket Option reader stopped: %s", exc)

    async def _handle_message(self, raw: Any) -> None:
        if isinstance(raw, bytes):
            text = raw.decode("utf-8", errors="ignore")
            await self._handle_payload_text(text)
            return
        text = str(raw)
        if text == "2":
            if self._ws is not None:
                await self._send("3")
            return
        if "NotAuthorized" in text:
            raise ConnectionError("Pocket Option rejected SSID")
        if text.startswith("42"):
            await self._handle_event_text(text[2:])
        elif text.startswith("451-"):
            # Next frame is usually a binary JSON attachment; handled in bytes branch.
            return
        elif text.startswith("{"):
            await self._handle_payload_text(text)

    async def _handle_event_text(self, payload: str) -> None:
        try:
            data = json.loads(payload)
        except json.JSONDecodeError:
            return
        if not isinstance(data, list) or not data:
            return
        event = data[0]
        body = data[1] if len(data) > 1 else {}
        if event == "successauth":
            self._auth.set()
        elif event in {"updateStream", "loadHistoryPeriod", "loadHistoryPeriodFast", "updateHistoryNew", "updateHistoryNewFast"}:
            self._resolve_candles(body)

    async def _handle_payload_text(self, text: str) -> None:
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            return
        if isinstance(data, dict):
            self._resolve_candles(data)
        elif isinstance(data, list) and data and isinstance(data[0], list):
            self._store_assets(data)
            return

    def _resolve_candles(self, body: Any) -> None:
        if not isinstance(body, dict):
            return
        asset = str(body.get("asset") or "")
        period = int(body.get("period") or 60)
        key = f"{asset}_{period}"
        future = self._pending.get(key)
        if (future is None or future.done()) and self._pending:
            key, future = next(iter(self._pending.items()))
        candles = parse_po_candles(body)
        waiter = self._history_waiters.get(asset) or (
            next(iter(self._history_waiters.values())) if self._history_waiters else None
        )
        if waiter is not None and not waiter.done() and candles:
            waiter.set_result(candles)
        if candles and future is not None and not future.done():
            future.set_result(candles)

    async def _fill_history(
        self,
        asset: str,
        period: int,
        candles: list[Candle],
        target: int,
    ) -> list[Candle]:
        merged = {candle.ts: candle for candle in candles}
        for _ in range(8):
            if len(merged) >= target or self._ws is None:
                break
            oldest = min(merged)
            loop = asyncio.get_running_loop()
            waiter: asyncio.Future[list[Candle]] = loop.create_future()
            self._history_waiters[asset] = waiter
            payload = json.dumps(
                [
                    "loadHistoryPeriod",
                    {
                        "asset": asset,
                        "index": oldest,
                        "time": oldest,
                        "offset": 9000,
                        "period": period,
                    },
                ]
            )
            await self._send(f"42{payload}")
            try:
                extra = await asyncio.wait_for(waiter, timeout=8)
            except asyncio.TimeoutError:
                break
            finally:
                self._history_waiters.pop(asset, None)
            before = len(merged)
            for candle in extra:
                merged[candle.ts] = candle
            if len(merged) == before:
                break
        return [merged[ts] for ts in sorted(merged)]

    async def _send(self, payload: str, timeout: float = 6.0) -> None:
        if self._ws is None:
            raise ConnectionError("Pocket Option is not connected")
        await asyncio.wait_for(self._ws.send(payload), timeout=timeout)

    async def wait_assets(self, timeout: float = 8.0) -> dict[str, dict[str, Any]]:
        try:
            await asyncio.wait_for(self._assets_ready.wait(), timeout=timeout)
        except asyncio.TimeoutError:
            logger.warning("Pocket Option asset list timeout")
        return self.assets

    def ranked_symbols(self) -> list[str]:
        tradable = [
            item
            for item in self.assets.values()
            if item.get("tradable") and item.get("symbol")
        ]
        tradable.sort(
            key=lambda item: (
                0 if item.get("is_otc") else 1,
                -float(item.get("payout") or 0),
                str(item.get("symbol")),
            )
        )
        return [str(item["symbol"]) for item in tradable]

    def _store_assets(self, rows: list[Any]) -> None:
        parsed = parse_po_assets(rows)
        if not parsed:
            return
        self.assets = parsed
        self._assets_ready.set()


def parse_po_candles(body: dict[str, Any]) -> list[Candle]:
    raw = body.get("candles") or body.get("data") or body.get("history") or []
    candles: list[Candle] = []
    if not isinstance(raw, list):
        return candles
    for item in raw:
        candle = _parse_one_candle(item)
        if candle:
            candles.append(candle)
    candles.sort(key=lambda c: c.ts)
    return candles


def _parse_one_candle(item: Any) -> Candle | None:
    try:
        if isinstance(item, dict):
            return Candle(
                ts=int(item.get("time") or item.get("timestamp") or 0),
                open=float(item.get("open", 0)),
                high=float(item.get("high", 0)),
                low=float(item.get("low", 0)),
                close=float(item.get("close", 0)),
                volume=float(item.get("volume", 0) or 0),
            )
        if isinstance(item, (list, tuple)) and len(item) >= 5:
            # Common wire format: [timestamp, open, close, high, low]
            return Candle(
                ts=int(item[0]),
                open=float(item[1]),
                close=float(item[2]),
                high=float(item[3]),
                low=float(item[4]),
                volume=float(item[5]) if len(item) > 5 else 0.0,
            )
    except (TypeError, ValueError):
        return None
    return None


def _guest_auth() -> str:
    token = "".join(random.choice(string.ascii_letters + string.digits) for _ in range(10))
    return "42" + json.dumps(["auth", {"token": token, "balance": 50000, "isFastHistory": True}])


def parse_po_assets(rows: list[Any]) -> dict[str, dict[str, Any]]:
    assets: dict[str, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, list) or len(row) < 15:
            continue
        symbol = str(row[1])
        try:
            payout = float(row[5] or 0)
        except (TypeError, ValueError):
            payout = 0.0
        assets[symbol] = {
            "symbol": symbol,
            "name": str(row[2]),
            "type": str(row[3]),
            "payout": payout,
            "is_otc": bool(row[9]) or symbol.endswith("_otc"),
            "tradable": bool(row[14]),
        }
    return assets


def _normalize_ssid(ssid: str) -> str:
    value = ssid.strip()
    if value.startswith("42"):
        return value
    if value.startswith("["):
        return "42" + value
    auth = {"session": value, "isDemo": 1, "uid": 136777537, "platform": 1, "isFastHistory": True}
    return "42" + json.dumps(["auth", auth])


def _ssid_is_demo(ssid: str) -> bool:
    return '"isDemo":0' not in ssid.replace(" ", "")


def _as_text(message: Any) -> str:
    if isinstance(message, bytes):
        return message.decode("utf-8", errors="ignore")
    return str(message)


async def _connect_ws(url: str, ssl_context: ssl.SSLContext) -> Any:
    kwargs = {
        "ssl": ssl_context,
        "open_timeout": 10,
        "max_size": 8 * 1024 * 1024,
        "ping_interval": None,
    }
    try:
        return await websockets.connect(url, additional_headers=HEADERS, **kwargs)
    except TypeError:
        return await websockets.connect(url, extra_headers=HEADERS, **kwargs)
