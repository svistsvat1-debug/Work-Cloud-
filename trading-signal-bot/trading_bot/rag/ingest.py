from __future__ import annotations

from pathlib import Path

from trading_bot.rag.sources import update_from_sources
from trading_bot.rag.store import KnowledgeBase


def ingest_inbox(knowledge: KnowledgeBase) -> int:
    inbox = knowledge.knowledge_dir / "inbox"
    inbox.mkdir(parents=True, exist_ok=True)
    return knowledge.load()


async def ingest_all(knowledge: KnowledgeBase) -> int:
    sources = knowledge.knowledge_dir / "sources.json"
    await update_from_sources(knowledge.knowledge_dir, sources)
    return knowledge.load()


def add_note(knowledge_dir: Path, name: str, text: str) -> Path:
    inbox = knowledge_dir / "inbox"
    inbox.mkdir(parents=True, exist_ok=True)
    safe = "".join(ch if ch.isalnum() or ch in {"-", "_"} else "_" for ch in name) or "note"
    path = inbox / f"{safe}.md"
    path.write_text(text.strip() + "\n", encoding="utf-8")
    return path
