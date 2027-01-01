from __future__ import annotations

from pathlib import Path

from trading_bot.learning.journal import SignalJournal
from trading_bot.rag.ingest import add_note
from trading_bot.rag.store import KnowledgeBase


def write_outcome_note(knowledge_dir: Path, item: dict) -> Path:
    status = item["status"]
    text = (
        f"Результат сигналу {item['symbol']}: {status}. "
        f"Вхід {item['entry']}, вихід {item['exit']}. "
        f"Напрямок {item.get('direction', '')}. "
        "Це спостереження з журналу, не нове ринкове правило."
    )
    folder = "wins" if status == "win" else "losses" if status == "loss" else "draws"
    target = knowledge_dir / "journal" / folder
    target.mkdir(parents=True, exist_ok=True)
    path = target / f"signal-{item['id']}.md"
    path.write_text(text + "\n", encoding="utf-8")
    return path


def weekly_review(journal: SignalJournal, knowledge: KnowledgeBase) -> str:
    stats = journal.stats()
    weights = journal.pattern_weights()
    weak = [name for name, weight in weights.items() if weight < 0.9]
    strong = [name for name, weight in weights.items() if weight > 1.1]
    lines = [
        f"Тижневий огляд: плюс {stats['wins']}, мінус {stats['losses']}, winrate {stats['winrate']}%.",
        "Сильніші патерни: " + (", ".join(strong) if strong else "поки немає"),
        "Слабші патерни: " + (", ".join(weak) if weak else "поки немає"),
    ]
    add_note(knowledge.knowledge_dir, "weekly_review", "\n".join(lines))
    knowledge.load()
    return "\n".join(lines)
