from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Literal
from zoneinfo import ZoneInfo

Direction = Literal["CALL", "PUT"]
SignalStatus = Literal["pending", "win", "loss", "draw", "skipped"]


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass(slots=True)
class Candle:
    ts: int
    open: float
    high: float
    low: float
    close: float
    volume: float = 0.0

    @property
    def body(self) -> float:
        return abs(self.close - self.open)

    @property
    def range(self) -> float:
        return max(self.high - self.low, 1e-12)

    @property
    def bullish(self) -> bool:
        return self.close >= self.open

    @property
    def upper_wick(self) -> float:
        return self.high - max(self.open, self.close)

    @property
    def lower_wick(self) -> float:
        return min(self.open, self.close) - self.low


@dataclass(slots=True)
class PairSeries:
    symbol: str
    source: str
    candles_1m: list[Candle]
    payout: float | None = None
    updated_at: datetime = field(default_factory=utcnow)
    higher_tf: dict[str, list[Candle]] = field(default_factory=dict)

    @property
    def last_price(self) -> float | None:
        if not self.candles_1m:
            return None
        return self.candles_1m[-1].close


@dataclass(slots=True)
class TimeframeView:
    timeframe: str
    trend: str
    ema_fast: float
    ema_slow: float
    rsi: float
    atr: float
    macd_hist: float
    last_close: float


@dataclass(slots=True)
class Candidate:
    symbol: str
    direction: Direction
    score: float
    expiration_min: int
    reasons: list[str]
    patterns: list[str]
    metrics: dict[str, float | str]
    last_price: float
    source: str


@dataclass(slots=True)
class Signal:
    symbol: str | None
    direction: Direction | None
    expiration_min: int | None
    confidence: int
    rationale: list[str]
    skip: bool
    skip_reason: str = ""
    raw_text: str = ""
    engine: str = "rules"
    candidates: list[Candidate] = field(default_factory=list)
    knowledge: list[str] = field(default_factory=list)
    entry_price: float | None = None
    created_at: datetime = field(default_factory=utcnow)

    def telegram_html(self) -> str:
        if self.skip or not self.symbol or not self.direction:
            reason = self.skip_reason or "Зараз немає сильної ситуації."
            return (
                "<b>Сигнал відсутній</b>\n"
                f"{reason}\n\n"
                "<i>Це аналітичний фільтр, а не гарантія результату. "
                "Ринок недетермінований.</i>"
            )
        direction_ua = "Вище" if self.direction == "CALL" else "Нижче"
        price = self._price_label()
        lines = [
            "<b>Торговий сигнал</b>",
            f"Пара: <b>{self.symbol}</b>",
            f"Час входу: <b>{self._entry_time_label()}</b>",
            f"Експірація: <b>{self.expiration_min} хв</b>",
            f"Напрямок: <b>{direction_ua}</b>",
            f"Поточна ціна: <b>{price}</b>",
            f"Впевненість: <b>{self.confidence}%</b>",
            f"Виплата: <b>{self._payout_label()}</b>",
            "",
            "<b>Обґрунтування:</b>",
        ]
        for item in self.rationale:
            lines.append(f"• {item}")
        lines.extend(
            [
                "",
                f"<i>Джерело аналізу: {self.engine}. "
                "Це інструмент фільтрації, а не магічний прогноз.</i>",
            ]
        )
        return "\n".join(lines)

    def _entry_time_label(self) -> str:
        stamp = self.created_at
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        local = stamp.astimezone(ZoneInfo("Europe/Warsaw"))
        return local.strftime("%H:%M:%S")

    def _price_label(self) -> str:
        price = self.entry_price
        if price is None:
            for candidate in self.candidates:
                if candidate.symbol == self.symbol:
                    price = candidate.last_price
                    break
        if price is None:
            return "немає даних"
        if abs(price) >= 100:
            return f"{price:.3f}"
        if abs(price) >= 1:
            return f"{price:.5f}"
        return f"{price:.6f}"

    def _payout_label(self) -> str:
        for candidate in self.candidates:
            if candidate.symbol == self.symbol:
                payout = candidate.metrics.get("payout")
                if payout:
                    return f"{float(payout):.0f}%"
        return "немає даних"
