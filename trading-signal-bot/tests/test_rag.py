from pathlib import Path

from trading_bot.rag.store import KnowledgeBase


def test_rag_finds_support_note(tmp_path: Path) -> None:
    knowledge_dir = tmp_path / "knowledge"
    knowledge_dir.mkdir()
    (knowledge_dir / "levels.md").write_text(
        "Підтримка — зона, де падіння раніше зупинялося. Для угоди Вище шукайте відбій від підтримки.",
        encoding="utf-8",
    )
    (knowledge_dir / "risk.md").write_text(
        "Журнал потрібен, щоб бачити winrate і не підвищувати ризик після серії мінусів.",
        encoding="utf-8",
    )
    kb = KnowledgeBase(knowledge_dir)
    assert kb.load() >= 2
    hits = kb.search("відбій від підтримки угода вище", k=1)
    assert hits
    assert "Підтримка" in hits[0]
