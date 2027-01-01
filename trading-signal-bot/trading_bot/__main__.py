from __future__ import annotations

import argparse
import asyncio
import logging
import sys

from trading_bot.backtest import backtest_universe
from trading_bot.config import get_settings
from trading_bot.learning.journal import SignalJournal
from trading_bot.learning.outcomes import settle_due_signals
from trading_bot.learning.review import weekly_review
from trading_bot.llm.gemini import GeminiClient
from trading_bot.pipeline import SignalPipeline
from trading_bot.quotes.service import QuoteService
from trading_bot.rag.ingest import ingest_all
from trading_bot.rag.store import KnowledgeBase


def build_runtime():
    settings = get_settings()
    settings.ensure_dirs()
    log_path = settings.data_dir / "bot.log"
    logging.basicConfig(
        level=getattr(logging, settings.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=[
            logging.StreamHandler(sys.stdout),
            logging.FileHandler(log_path, encoding="utf-8"),
        ],
        force=True,
    )
    quotes = QuoteService(settings)
    knowledge = KnowledgeBase(settings.knowledge_dir, vector_db=settings.vector_db_path)
    knowledge.load()
    journal = SignalJournal(settings.db_path)
    gemini = GeminiClient(settings.gemini_api_key, settings.gemini_model)
    pipeline = SignalPipeline(settings, quotes, knowledge, journal, gemini)
    return settings, quotes, knowledge, journal, pipeline


async def cmd_signal() -> int:
    settings, quotes, knowledge, journal, pipeline = build_runtime()
    await quotes.start()
    try:
        signal = await pipeline.generate()
        print(signal.telegram_html().replace("<b>", "").replace("</b>", "").replace("<i>", "").replace("</i>", ""))
        print(f"\nquotes={quotes.active_source} knowledge_chunks={len(knowledge.chunks)}")
        return 0
    finally:
        await quotes.stop()


async def cmd_bot() -> int:
    from trading_bot.bot import run_bot

    settings, quotes, knowledge, journal, pipeline = build_runtime()
    await run_bot(settings, pipeline, quotes, journal, knowledge)
    return 0


async def cmd_ingest() -> int:
    _, _, knowledge, _, _ = build_runtime()
    count = await ingest_all(knowledge)
    print(f"knowledge chunks: {count}")
    return 0


async def cmd_backtest() -> int:
    _, quotes, _, _, _ = build_runtime()
    await quotes.start()
    try:
        series = await quotes.snapshot()
        report = backtest_universe(series, min_score=55.0)
        print(f"winrate={report['winrate']}% wins={report['wins']} losses={report['losses']}")
        for row in report["pairs"]:
            print(
                f"{row['symbol']}: trades={row['trades']} winrate={row['winrate']}% skips={row['skips']}"
            )
        return 0
    finally:
        await quotes.stop()


async def cmd_review() -> int:
    _, _, knowledge, journal, _ = build_runtime()
    print(weekly_review(journal, knowledge))
    return 0


async def cmd_settle() -> int:
    _, quotes, _, journal, _ = build_runtime()
    await quotes.start()
    try:
        settled = await settle_due_signals(journal, quotes)
        print(f"settled: {len(settled)}")
        for item in settled:
            print(item)
        return 0
    finally:
        await quotes.stop()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="AI trading signal bot")
    parser.add_argument("command", choices=["bot", "signal", "ingest", "settle", "backtest", "review"])
    args = parser.parse_args(argv)
    commands = {
        "bot": cmd_bot,
        "signal": cmd_signal,
        "ingest": cmd_ingest,
        "settle": cmd_settle,
        "backtest": cmd_backtest,
        "review": cmd_review,
    }
    return asyncio.run(commands[args.command]())


if __name__ == "__main__":
    sys.exit(main())
