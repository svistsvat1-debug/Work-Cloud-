"""TradingView chart websocket client for live 1-minute candles.

Uses TradingView's public chart socket. The protocol is unofficial and can change.
This module only reads candles.
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
import re
import string

import websockets

from trading_bot.models import Candle

logger = logging.getLogger(__name__)

TV_URL = "wss://data.tradingview.com/socket.io/websocket"
TV_HEADERS = {"Origin": "https://data.tradingview.com"}
VALUE_RE = re.compile(r'"v":\[([^\]]+)\]')
HEARTBEAT_RE = re.compile(r"~m~\d+~m~~h~\d+$")


async def fetch_tradingview_candles(
    symbol: str,
    bars: int = 500,
    interval: str = "1",
    timeout: float = 15.0,
) -> list[Candle]:
    session = _session("cs_")
    try:
        ws = await _connect()
    except Exception as exc:  # noqa: BLE001
        raise ConnectionError(f"TradingView connect failed: {exc}") from exc
    try:
        await ws.send(_pack("set_auth_token", ["unauthorized_user_token"]))
        await ws.send(_pack("chart_create_session", [session, ""]))
        resolve = '={"symbol":"%s","adjustment":"splits","session":"regular"}' % symbol
        await ws.send(_pack("resolve_symbol", [session, "sds_sym_1", resolve]))
        await ws.send(_pack("create_series", [session, "sds_1", "s1", "sds_sym_1", interval, bars]))
        raw = await _collect(ws, timeout)
    finally:
        await ws.close()
    candles = parse_tradingview_payload(raw)
    if not candles:
        raise RuntimeError(f"TradingView returned no candles for {symbol}")
    return candles[-bars:]


def parse_tradingview_payload(raw: str) -> list[Candle]:
    candles: list[Candle] = []
    seen: set[int] = set()
    for match in VALUE_RE.finditer(raw):
        parts = [part.strip() for part in match.group(1).split(",")]
        if len(parts) < 5:
            continue
        try:
            ts = int(float(parts[0]))
            candle = Candle(
                ts=ts,
                open=float(parts[1]),
                high=float(parts[2]),
                low=float(parts[3]),
                close=float(parts[4]),
                volume=float(parts[5]) if len(parts) > 5 else 0.0,
            )
        except ValueError:
            continue
        if ts in seen:
            continue
        seen.add(ts)
        candles.append(candle)
    candles.sort(key=lambda item: item.ts)
    return candles


async def _collect(ws, timeout: float) -> str:
    chunks: list[str] = []
    deadline = asyncio.get_running_loop().time() + timeout
    while True:
        remaining = deadline - asyncio.get_running_loop().time()
        if remaining <= 0:
            break
        try:
            message = await asyncio.wait_for(ws.recv(), timeout=remaining)
        except asyncio.TimeoutError:
            break
        text = message.decode("utf-8", "ignore") if isinstance(message, bytes) else str(message)
        chunks.append(text)
        if HEARTBEAT_RE.match(text):
            await ws.send(text)
        if "series_completed" in text or "symbol_error" in text or "series_error" in text:
            break
    return "".join(chunks)


async def _connect():
    kwargs = {"open_timeout": 12, "max_size": 8_000_000}
    try:
        return await websockets.connect(TV_URL, additional_headers=TV_HEADERS, **kwargs)
    except TypeError:
        return await websockets.connect(TV_URL, extra_headers=TV_HEADERS, **kwargs)


def _pack(func: str, params: list) -> str:
    payload = json.dumps({"m": func, "p": params}, separators=(",", ":"))
    return f"~m~{len(payload)}~m~{payload}"


def _session(prefix: str) -> str:
    return prefix + "".join(random.choice(string.ascii_lowercase) for _ in range(12))
