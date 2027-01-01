from __future__ import annotations

import asyncio
import logging
import os
import time
from datetime import datetime, timezone
from pathlib import Path

from aiogram import Bot, Dispatcher, F, Router
from aiogram.client.default import DefaultBotProperties
from aiogram.client.session.aiohttp import AiohttpSession
from aiogram.enums import ParseMode
from aiogram.filters import Command, CommandStart
from aiogram.types import KeyboardButton, Message, ReplyKeyboardMarkup
from apscheduler.schedulers.asyncio import AsyncIOScheduler

from trading_bot.config import Settings
from trading_bot.backtest import backtest_universe
from trading_bot.learning.journal import SignalJournal
from trading_bot.learning.outcomes import settle_due_signals
from trading_bot.learning.review import weekly_review, write_outcome_note
from trading_bot.pipeline import SignalPipeline
from trading_bot.quotes.service import QuoteService
from trading_bot.rag.ingest import add_note, ingest_all
from trading_bot.rag.store import KnowledgeBase

logger = logging.getLogger(__name__)
router = Router()


def main_keyboard() -> ReplyKeyboardMarkup:
    return ReplyKeyboardMarkup(
        keyboard=[
            [KeyboardButton(text="Отримати сигнал")],
            [KeyboardButton(text="Історія"), KeyboardButton(text="Статистика")],
        ],
        resize_keyboard=True,
    )


class BotApp:
    def __init__(
        self,
        settings: Settings,
        pipeline: SignalPipeline,
        quotes: QuoteService,
        journal: SignalJournal,
        knowledge: KnowledgeBase,
    ) -> None:
        self.settings = settings
        self.pipeline = pipeline
        self.quotes = quotes
        self.journal = journal
        self.knowledge = knowledge
        self.scheduler = AsyncIOScheduler()

    def setup(self, dp: Dispatcher) -> None:
        dp["app"] = self
        dp.include_router(router)

    async def start_jobs(self, bot: Bot) -> None:
        self.scheduler.add_job(
            self._settle_job,
            "interval",
            minutes=1,
            args=[bot],
            id="settle",
            next_run_time=datetime.now(timezone.utc),
        )
        self.scheduler.add_job(self._ingest_job, "cron", hour=6, minute=10, id="ingest")
        self.scheduler.add_job(self._review_job, "cron", day_of_week="sun", hour=7, minute=0, id="review")
        self.scheduler.start()

    async def _settle_job(self, bot: Bot) -> None:
        settled = await settle_due_signals(self.journal, self.quotes)
        if settled:
            for item in settled:
                write_outcome_note(self.knowledge.knowledge_dir, item)
            self.knowledge.load()
        for item in settled:
            chat_id = item.get("chat_id")
            if not chat_id:
                continue
            status_ua = {"win": "плюс", "loss": "мінус", "draw": "нічия"}.get(item["status"], item["status"])
            try:
                await bot.send_message(
                    chat_id,
                    (
                        f"Результат сигналу #{item['id']} {item['symbol']}: <b>{status_ua}</b>\n"
                        f"Вхід: {item['entry']:.6f} → вихід: {item['exit']:.6f}"
                    ),
                )
            except Exception as exc:  # noqa: BLE001
                logger.warning("Failed to send settlement to %s: %s", chat_id, exc)

    async def _ingest_job(self) -> None:
        count = await ingest_all(self.knowledge)
        logger.info("Daily knowledge reload: %s chunks", count)

    async def _review_job(self) -> None:
        text = weekly_review(self.journal, self.knowledge)
        logger.info("Weekly review:\n%s", text)


@router.message(CommandStart())
async def cmd_start(message: Message) -> None:
    await message.answer(
        "Бот торгових сигналів готовий.\n"
        "Натисніть «Отримати сигнал» або надішліть /signal.\n"
        "Це аналітичний фільтр, а не гарантія прибутку.",
        reply_markup=main_keyboard(),
    )


@router.message(Command("signal"))
@router.message(F.text.casefold() == "сигнал")
@router.message(F.text == "Отримати сигнал")
async def cmd_signal(message: Message, app: BotApp) -> None:
    wait = await message.answer("Збираю котирування і фільтрую пари…")
    try:
        signal = await asyncio.wait_for(app.pipeline.generate(chat_id=message.chat.id), timeout=40)
        await wait.edit_text(signal.telegram_html())
    except Exception:
        logger.exception("Signal request failed")
        await wait.edit_text("Не вдалося зібрати сигнал. Спробуйте ще раз за хвилину.")


@router.message(Command("history"))
@router.message(F.text == "Історія")
async def cmd_history(message: Message, app: BotApp) -> None:
    rows = app.journal.history(8)
    if not rows:
        await message.answer("Історія порожня.")
        return
    lines = ["<b>Останні сигнали</b>"]
    for row in rows:
        if row["skip"]:
            lines.append(f"#{row['id']}: пропуск")
            continue
        direction = "Вище" if row["direction"] == "CALL" else "Нижче"
        lines.append(
            f"#{row['id']}: {row['symbol']} {direction} {row['expiration_min']}хв "
            f"· {row['confidence']}% · {row['status']}"
        )
    await message.answer("\n".join(lines))


@router.message(Command("stats"))
@router.message(F.text == "Статистика")
async def cmd_stats(message: Message, app: BotApp) -> None:
    stats = app.journal.stats()
    await message.answer(
        "Статистика журналу:\n"
        f"Очікують: {stats['pending']}\n"
        f"Плюс: {stats['wins']}\n"
        f"Мінус: {stats['losses']}\n"
        f"Нічия: {stats['draws']}\n"
        f"Winrate: {stats['winrate']}%"
    )


@router.message(Command("status"))
async def cmd_status(message: Message, app: BotApp) -> None:
    series = await app.quotes.snapshot()
    await message.answer(
        f"Джерело котирувань: {app.quotes.active_source}\n"
        f"Пар у пам'яті: {len(series)}\n"
        f"Фрагментів знань: {len(app.knowledge.chunks)}\n"
        f"Остання помилка котирувань: {app.quotes.last_error or 'немає'}\n"
        f"Gemini: {'увімкнено' if app.pipeline.gemini.enabled else 'вимкнено, працюють правила'}"
    )


@router.message(Command("ingest"))
async def cmd_ingest(message: Message, app: BotApp) -> None:
    if not _is_admin(app.settings, message):
        await message.answer("Команда лише для адміністратора.")
        return
    count = await ingest_all(app.knowledge)
    await message.answer(f"Базу знань оновлено. Фрагментів: {count}.")


@router.message(Command("learn"))
async def cmd_learn(message: Message, app: BotApp) -> None:
    if not _is_admin(app.settings, message):
        await message.answer("Команда лише для адміністратора.")
        return
    text = (message.text or "").split(maxsplit=1)
    if len(text) < 2:
        await message.answer("Надішліть: /learn текст нового матеріалу")
        return
    add_note(app.knowledge.knowledge_dir, "admin_note", text[1])
    count = app.knowledge.load()
    await message.answer(f"Матеріал додано. Фрагментів у базі: {count}.")


@router.message(Command("backtest"))
async def cmd_backtest(message: Message, app: BotApp) -> None:
    if not _is_admin(app.settings, message):
        await message.answer("Команда лише для адміністратора.")
        return
    series = await app.quotes.snapshot()
    report = backtest_universe(series, min_score=app.settings.min_candidate_score)
    await message.answer(
        f"Бектест: winrate {report['winrate']}% · плюс {report['wins']} · мінус {report['losses']}"
    )


@router.message(Command("review"))
async def cmd_review(message: Message, app: BotApp) -> None:
    if not _is_admin(app.settings, message):
        await message.answer("Команда лише для адміністратора.")
        return
    await message.answer(weekly_review(app.journal, app.knowledge))


@router.message(Command("knowledge"))
async def cmd_knowledge(message: Message, app: BotApp) -> None:
    await message.answer(f"У базі знань зараз {len(app.knowledge.chunks)} фрагментів.")


@router.message()
async def cmd_fallback(message: Message) -> None:
    await message.answer(
        "Напишіть «Отримати сигнал» або /signal.",
        reply_markup=main_keyboard(),
    )


def _is_admin(settings: Settings, message: Message) -> bool:
    if not settings.admin_id_set:
        return True
    user_id = message.from_user.id if message.from_user else 0
    return user_id in settings.admin_id_set


async def run_bot(
    settings: Settings,
    pipeline: SignalPipeline,
    quotes: QuoteService,
    journal: SignalJournal,
    knowledge: KnowledgeBase,
) -> None:
    if not settings.telegram_bot_token:
        raise RuntimeError("TELEGRAM_BOT_TOKEN is missing")
    session = AiohttpSession(timeout=40)
    bot = Bot(
        settings.telegram_bot_token,
        session=session,
        default=DefaultBotProperties(parse_mode=ParseMode.HTML),
    )
    dp = Dispatcher()
    app = BotApp(settings, pipeline, quotes, journal, knowledge)
    app.setup(dp)
    heartbeat = settings.data_dir / "bot.heartbeat"
    watch = asyncio.create_task(_watch_runtime(heartbeat))
    await quotes.start(wait=False)
    await app.start_jobs(bot)
    try:
        await dp.start_polling(bot, polling_timeout=20, handle_signals=False)
    finally:
        watch.cancel()
        app.scheduler.shutdown(wait=False)
        await quotes.stop()
        await bot.session.close()


def runtime_paused(previous_wall: float, now_wall: float, limit: float = 12.0) -> bool:
    return now_wall - previous_wall > limit


async def _watch_runtime(heartbeat: Path) -> None:
    heartbeat.parent.mkdir(parents=True, exist_ok=True)
    wall = time.time()
    try:
        while True:
            heartbeat.write_text(str(time.time()), encoding="utf-8")
            await asyncio.sleep(2)
            now = time.time()
            if runtime_paused(wall, now, limit=12):
                logger.error("Runtime pause detected (%.0fs), restarting bot", now - wall)
                os._exit(75)
            wall = now
    except asyncio.CancelledError:
        return
