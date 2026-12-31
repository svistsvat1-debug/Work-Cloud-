from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

TOKEN_RE = re.compile(r"[a-zA-Zа-яА-ЯіїєґІЇЄҐ0-9_]+", re.UNICODE)


@dataclass(slots=True)
class Chunk:
    doc_id: str
    text: str
    tokens: list[str]


class KnowledgeBase:
    """Hybrid RAG: BM25 keyword search plus local TF-IDF vectors."""

    def __init__(self, knowledge_dir: Path, vector_db: Path | None = None) -> None:
        self.knowledge_dir = knowledge_dir
        self.chunks: list[Chunk] = []
        self.doc_freq: Counter[str] = Counter()
        self.avg_len = 1.0
        self.vectors = None
        if vector_db is not None:
            from trading_bot.rag.vectors import LocalVectorIndex

            self.vectors = LocalVectorIndex(vector_db)

    def load(self) -> int:
        self.chunks = []
        files = sorted(
            [
                path
                for path in self.knowledge_dir.rglob("*")
                if path.is_file() and path.suffix.lower() in {".md", ".txt"}
            ]
        )
        seen_text: set[str] = set()
        for path in files:
            text = path.read_text(encoding="utf-8", errors="ignore")
            rel = str(path.relative_to(self.knowledge_dir))
            for piece in chunk_text(text):
                key = piece[:160]
                if key in seen_text:
                    continue
                seen_text.add(key)
                tokens = tokenize(piece)
                if len(tokens) < 8:
                    continue
                self.chunks.append(Chunk(doc_id=rel, text=piece, tokens=tokens))
        self._rebuild_stats()
        if self.vectors is not None:
            self.vectors.rebuild(self.chunks)
        return len(self.chunks)

    def ingest_file(self, path: Path) -> int:
        target_dir = self.knowledge_dir / "inbox"
        target_dir.mkdir(parents=True, exist_ok=True)
        dest = target_dir / path.name
        dest.write_text(path.read_text(encoding="utf-8", errors="ignore"), encoding="utf-8")
        return self.load()

    def search(self, query: str, k: int = 5) -> list[str]:
        if not self.chunks:
            self.load()
        q_tokens = tokenize(query)
        if not q_tokens or not self.chunks:
            return []
        bm25_scores: dict[str, float] = {}
        n_docs = len(self.chunks)
        for chunk in self.chunks:
            score = bm25(q_tokens, chunk.tokens, self.doc_freq, n_docs, self.avg_len)
            if score > 0:
                bm25_scores[chunk.text] = score
        vector_scores: dict[str, float] = {}
        if self.vectors is not None:
            for score, text in self.vectors.search(query, k=max(k * 3, 8)):
                # text is "[doc] body"
                body = text.split("] ", 1)[-1]
                vector_scores[body] = score
        combined: dict[str, float] = {}
        max_bm25 = max(bm25_scores.values(), default=1.0) or 1.0
        for text, score in bm25_scores.items():
            combined[text] = 0.6 * (score / max_bm25)
        for text, score in vector_scores.items():
            combined[text] = combined.get(text, 0.0) + 0.4 * score
        ranked = sorted(combined.items(), key=lambda item: item[1], reverse=True)
        results: list[str] = []
        seen: set[str] = set()
        by_text = {chunk.text: chunk for chunk in self.chunks}
        for text, _ in ranked:
            chunk = by_text.get(text)
            if chunk is None:
                continue
            key = chunk.text[:80]
            if key in seen:
                continue
            seen.add(key)
            results.append(f"[{chunk.doc_id}] {chunk.text}")
            if len(results) >= k:
                break
        return results

    def _rebuild_stats(self) -> None:
        self.doc_freq = Counter()
        total_len = 0
        for chunk in self.chunks:
            total_len += len(chunk.tokens)
            self.doc_freq.update(set(chunk.tokens))
        self.avg_len = (total_len / len(self.chunks)) if self.chunks else 1.0


def tokenize(text: str) -> list[str]:
    return [token.lower() for token in TOKEN_RE.findall(text)]


def chunk_text(text: str, max_chars: int = 700) -> list[str]:
    parts = [part.strip() for part in re.split(r"\n\s*\n", text) if part.strip()]
    chunks: list[str] = []
    buf = ""
    for part in parts:
        if len(buf) + len(part) + 2 <= max_chars:
            buf = f"{buf}\n\n{part}".strip()
        else:
            if buf:
                chunks.append(buf)
            if len(part) <= max_chars:
                buf = part
            else:
                for i in range(0, len(part), max_chars):
                    chunks.append(part[i : i + max_chars])
                buf = ""
    if buf:
        chunks.append(buf)
    return chunks


def bm25(
    query: list[str],
    doc: list[str],
    doc_freq: Counter[str],
    n_docs: int,
    avg_len: float,
    k1: float = 1.5,
    b: float = 0.75,
) -> float:
    tf = Counter(doc)
    score = 0.0
    doc_len = max(len(doc), 1)
    for term in query:
        if term not in tf:
            continue
        df = doc_freq.get(term, 0)
        idf = math.log(1 + (n_docs - df + 0.5) / (df + 0.5))
        freq = tf[term]
        denom = freq + k1 * (1 - b + b * doc_len / max(avg_len, 1.0))
        score += idf * (freq * (k1 + 1) / denom)
    return score
