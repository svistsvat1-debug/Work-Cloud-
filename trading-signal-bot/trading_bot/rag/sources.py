from __future__ import annotations

import hashlib
import json
import logging
import re
from pathlib import Path
from xml.etree import ElementTree

import httpx

logger = logging.getLogger(__name__)

TAG_RE = re.compile(r"<[^>]+>")


async def update_from_sources(knowledge_dir: Path, sources_path: Path) -> int:
    if not sources_path.exists():
        return 0
    config = json.loads(sources_path.read_text(encoding="utf-8"))
    auto_dir = knowledge_dir / "auto"
    auto_dir.mkdir(parents=True, exist_ok=True)
    saved = 0
    async with httpx.AsyncClient(timeout=25.0, follow_redirects=True, headers={"User-Agent": "trading-signal-bot/1.0"}) as client:
        for feed in config.get("rss", []):
            saved += await _ingest_rss(client, feed, auto_dir)
        for video_id in config.get("youtube", []):
            saved += await _ingest_youtube(client, str(video_id), auto_dir)
        for url in config.get("pages", []):
            saved += await _ingest_page(client, str(url), auto_dir)
    return saved


async def _ingest_rss(client: httpx.AsyncClient, feed_url: str, auto_dir: Path) -> int:
    try:
        response = await client.get(feed_url)
        response.raise_for_status()
    except Exception as exc:  # noqa: BLE001
        logger.warning("RSS fetch failed for %s: %s", feed_url, exc)
        return 0
    saved = 0
    try:
        root = ElementTree.fromstring(response.text)
    except ElementTree.ParseError:
        logger.warning("RSS parse failed for %s", feed_url)
        return 0
    items = root.findall(".//item") or root.findall(".//{http://www.w3.org/2005/Atom}entry")
    for item in items[:12]:
        title = _child_text(item, "title") or "rss"
        summary = _child_text(item, "description") or _child_text(item, "summary") or ""
        text = _clean(f"{title}\n\n{summary}")
        if len(text) < 80:
            continue
        if _write_unique(auto_dir, f"rss-{_slug(title)}", text):
            saved += 1
    return saved


async def _ingest_youtube(client: httpx.AsyncClient, video_id: str, auto_dir: Path) -> int:
    video_id = video_id.strip()
    if "watch?v=" in video_id:
        video_id = video_id.split("watch?v=", 1)[1].split("&", 1)[0]
    url = f"https://youtubetranscript.com/?server_vid2={video_id}"
    # Public timedtext endpoint; skip quietly if the video has no captions.
    caption_url = f"https://www.youtube.com/api/timedtext?lang=en&v={video_id}"
    text = ""
    for candidate in (caption_url, url):
        try:
            response = await client.get(candidate)
            if response.status_code == 200 and response.text.strip():
                text = _clean(_strip_timedtext(response.text))
                if len(text) >= 80:
                    break
        except Exception as exc:  # noqa: BLE001
            logger.warning("YouTube transcript failed for %s: %s", video_id, exc)
    if len(text) < 80:
        return 0
    return 1 if _write_unique(auto_dir, f"yt-{video_id}", text[:8000]) else 0


async def _ingest_page(client: httpx.AsyncClient, url: str, auto_dir: Path) -> int:
    try:
        response = await client.get(url)
        response.raise_for_status()
    except Exception as exc:  # noqa: BLE001
        logger.warning("Page fetch failed for %s: %s", url, exc)
        return 0
    text = _clean(TAG_RE.sub(" ", response.text))
    if len(text) < 120:
        return 0
    return 1 if _write_unique(auto_dir, f"page-{_slug(url)}", text[:8000]) else 0


def _child_text(item: ElementTree.Element, name: str) -> str:
    node = item.find(name)
    if node is None:
        node = item.find(f"{{http://www.w3.org/2005/Atom}}{name}")
    return "".join(node.itertext()).strip() if node is not None else ""


def _strip_timedtext(raw: str) -> str:
    raw = raw.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
    return TAG_RE.sub(" ", raw)


def _clean(text: str) -> str:
    text = TAG_RE.sub(" ", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


def _slug(value: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", value).strip("-").lower()
    return (slug or "item")[:60]


def _write_unique(directory: Path, stem: str, text: str) -> bool:
    digest = hashlib.sha1(text.encode("utf-8")).hexdigest()[:10]
    path = directory / f"{stem}-{digest}.md"
    if path.exists():
        return False
    path.write_text(text + "\n", encoding="utf-8")
    return True
