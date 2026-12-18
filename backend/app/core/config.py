"""Runtime settings, read once from the environment at startup."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

__all__ = ["DEFAULT_HOME", "DEFAULT_LOCAL_LLM_URL", "DEFAULT_PORT", "DEFAULT_UI_DIR", "Settings"]

DEFAULT_PORT = 8417
# <repo>/private: git-ignored, so personal data is never committed.
DEFAULT_HOME = Path(__file__).resolve().parents[3] / "private"
_AI_PROVIDERS = ("auto", "anthropic", "claude-code", "local", "off")
# Ollama's OpenAI-compatible API; LM Studio is http://127.0.0.1:1234/v1.
DEFAULT_LOCAL_LLM_URL = "http://127.0.0.1:11434/v1"
# <repo>/frontend/dist: the built UI, served by the API when present.
DEFAULT_UI_DIR = Path(__file__).resolve().parents[3] / "frontend" / "dist"


@dataclass(frozen=True)
class Settings:
    home: Path = DEFAULT_HOME
    port: int = DEFAULT_PORT
    dev: bool = False
    agent_enabled: bool = False
    ai_field_match: bool = False
    ai_provider: str = "auto"  # auto | anthropic | claude-code | local | off
    ai_model: str | None = None  # Claude model; None: each provider's default
    local_llm_url: str = DEFAULT_LOCAL_LLM_URL
    local_llm_model: str | None = None  # None: the first model the local server lists
    ui_dir: Path | None = DEFAULT_UI_DIR

    def __post_init__(self) -> None:
        if not 1 <= self.port <= 65535:
            raise ValueError(f"invalid port: {self.port}")
        if self.ai_provider not in _AI_PROVIDERS:
            raise ValueError(f"TAILOR_AI_PROVIDER must be one of {', '.join(_AI_PROVIDERS)}, got {self.ai_provider!r}")
        parsed = urlparse(self.local_llm_url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"TAILOR_LOCAL_LLM_URL must be an http(s) URL, got {self.local_llm_url!r}")

    @classmethod
    def from_env(cls) -> "Settings":
        port_text = os.environ.get("TAILOR_PORT", str(DEFAULT_PORT))
        try:
            port = int(port_text)
        except ValueError as exc:
            raise ValueError(f"TAILOR_PORT must be an integer, got {port_text!r}") from exc
        return cls(
            home=Path(os.environ.get("TAILOR_HOME", DEFAULT_HOME)).expanduser().resolve(),
            port=port,
            dev=os.environ.get("TAILOR_DEV", "").lower() in {"1", "true", "yes"},
            agent_enabled=os.environ.get("TAILOR_AGENT_ENABLED", "").lower() in {"1", "true", "yes"},
            ai_field_match=os.environ.get("TAILOR_AI_FIELD_MATCH", "").lower() in {"1", "true", "yes"},
            ai_provider=os.environ.get("TAILOR_AI_PROVIDER", "auto").strip().lower() or "auto",
            ai_model=os.environ.get("TAILOR_AI_MODEL", "").strip() or None,
            local_llm_url=os.environ.get("TAILOR_LOCAL_LLM_URL", "").strip() or DEFAULT_LOCAL_LLM_URL,
            local_llm_model=os.environ.get("TAILOR_LOCAL_LLM_MODEL", "").strip() or None,
            ui_dir=Path(os.environ.get("TAILOR_UI_DIR", DEFAULT_UI_DIR)).expanduser().resolve(),
        )
