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
    """Local BM25 knowledge store. No paid embedding API required."""

    def __init__(self, knowledge_dir: Path) -> None:
        self.knowledge_dir = knowledge_dir
        self.chunks: list[Chunk] = []
        self.doc_freq: Counter[str] = Counter()
        self.avg_len = 1.0

    def load(self) -> int:
        self.chunks = []
        files = sorted(
            [
                path
                for path in self.knowledge_dir.rglob("*")
                if path.is_file() and path.suffix.lower() in {".md", ".txt"}
            ]
        )
        for path in files:
            text = path.read_text(encoding="utf-8", errors="ignore")
            rel = str(path.relative_to(self.knowledge_dir))
            for piece in chunk_text(text):
                tokens = tokenize(piece)
                if len(tokens) < 8:
                    continue
                self.chunks.append(Chunk(doc_id=rel, text=piece, tokens=tokens))
        self._rebuild_stats()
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
        scored: list[tuple[float, Chunk]] = []
        n_docs = len(self.chunks)
        for chunk in self.chunks:
            score = bm25(q_tokens, chunk.tokens, self.doc_freq, n_docs, self.avg_len)
            if score > 0:
                scored.append((score, chunk))
        scored.sort(key=lambda item: item[0], reverse=True)
        results: list[str] = []
        seen: set[str] = set()
        for _, chunk in scored:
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
