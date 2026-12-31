from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    telegram_bot_token: str = ""
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    pocket_option_ssid: str = ""
    pocket_option_demo: bool = True
    quote_source: str = "tradingview"
    admin_ids: str = ""
    candle_limit: int = 500
    min_candidate_score: float = 55.0
    quote_refresh_seconds: int = 45
    data_dir: Path = Field(default=ROOT_DIR / "data")
    log_level: str = "INFO"
    knowledge_dir: Path = Field(default=ROOT_DIR / "knowledge")

    @property
    def db_path(self) -> Path:
        return self.data_dir / "signals.db"

    @property
    def vector_db_path(self) -> Path:
        return self.data_dir / "vectors.db"

    @property
    def admin_id_set(self) -> set[int]:
        ids: set[int] = set()
        for part in self.admin_ids.split(","):
            part = part.strip()
            if part.isdigit():
                ids.add(int(part))
        return ids

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        (self.knowledge_dir / "inbox").mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    settings = Settings()
    if not settings.data_dir.is_absolute():
        settings.data_dir = (ROOT_DIR / settings.data_dir).resolve()
    settings.ensure_dirs()
    return settings
