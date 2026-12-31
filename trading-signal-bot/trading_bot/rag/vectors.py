from __future__ import annotations

import json
import math
import sqlite3
from pathlib import Path

from trading_bot.rag.store import Chunk, tokenize


class LocalVectorIndex:
    """Sparse TF-IDF vectors persisted in SQLite. Works without an embedding API."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS vectors (
                    chunk_id TEXT PRIMARY KEY,
                    doc_id TEXT NOT NULL,
                    text TEXT NOT NULL,
                    vector TEXT NOT NULL
                )
                """
            )

    def rebuild(self, chunks: list[Chunk]) -> int:
        df: dict[str, int] = {}
        tokenized = []
        for chunk in chunks:
            tokenized.append(chunk.tokens)
            for term in set(chunk.tokens):
                df[term] = df.get(term, 0) + 1
        n_docs = max(len(chunks), 1)
        with self._connect() as conn:
            conn.execute("DELETE FROM vectors")
            for i, chunk in enumerate(chunks):
                vector = tfidf(chunk.tokens, df, n_docs)
                conn.execute(
                    "INSERT INTO vectors(chunk_id, doc_id, text, vector) VALUES (?, ?, ?, ?)",
                    (f"{chunk.doc_id}:{i}", chunk.doc_id, chunk.text, json.dumps(vector)),
                )
        return len(chunks)

    def search(self, query: str, k: int = 5) -> list[tuple[float, str]]:
        q_tokens = tokenize(query)
        if not q_tokens:
            return []
        with self._connect() as conn:
            rows = conn.execute("SELECT doc_id, text, vector FROM vectors").fetchall()
        if not rows:
            return []
        df: dict[str, int] = {}
        parsed = []
        for row in rows:
            vector = json.loads(row["vector"])
            parsed.append((row, vector))
            for term in vector:
                df[term] = df.get(term, 0) + 1
        q_vec = tfidf(q_tokens, df, max(len(rows), 1))
        scored: list[tuple[float, str]] = []
        for row, vector in parsed:
            score = cosine(q_vec, vector)
            if score > 0:
                scored.append((score, f"[{row['doc_id']}] {row['text']}"))
        scored.sort(key=lambda item: item[0], reverse=True)
        return scored[:k]


def tfidf(tokens: list[str], df: dict[str, int], n_docs: int) -> dict[str, float]:
    tf: dict[str, int] = {}
    for token in tokens:
        tf[token] = tf.get(token, 0) + 1
    vector: dict[str, float] = {}
    length = max(len(tokens), 1)
    for term, count in tf.items():
        idf = math.log(1 + n_docs / (1 + df.get(term, 0)))
        vector[term] = (count / length) * idf
    return vector


def cosine(a: dict[str, float], b: dict[str, float]) -> float:
    if not a or not b:
        return 0.0
    dot = sum(value * b.get(term, 0.0) for term, value in a.items())
    na = math.sqrt(sum(value * value for value in a.values()))
    nb = math.sqrt(sum(value * value for value in b.values()))
    if na == 0 or nb == 0:
        return 0.0
    return dot / (na * nb)
