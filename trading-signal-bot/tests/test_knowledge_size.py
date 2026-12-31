from pathlib import Path

from trading_bot.rag.store import KnowledgeBase


def test_knowledge_base_has_hundreds_of_chunks(tmp_path: Path) -> None:
    knowledge_dir = Path(__file__).resolve().parents[1] / "knowledge"
    kb = KnowledgeBase(knowledge_dir, vector_db=tmp_path / "vectors.db")
    count = kb.load()
    assert count >= 200
    hits = kb.search("бичаче поглинання підтримка тренд", k=3)
    assert hits
