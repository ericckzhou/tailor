"""Runtime settings, read once from the environment at startup."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

__all__ = ["Settings", "DEFAULT_PORT", "DEFAULT_HOME", "DEFAULT_AI_MODEL"]

DEFAULT_PORT = 8765
# <repo>/private: git-ignored, so personal data is never committed.
DEFAULT_HOME = Path(__file__).resolve().parents[3] / "private"
DEFAULT_AI_MODEL = "claude-opus-5-5"


@dataclass(frozen=True)
class Settings:
    home: Path = DEFAULT_HOME
    port: int = DEFAULT_PORT
    dev: bool = False
    ai_model: str = DEFAULT_AI_MODEL

    def __post_init__(self) -> None:
        if not 1 <= self.port <= 65535:
            raise ValueError(f"invalid port: {self.port}")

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
            ai_model=os.environ.get("TAILOR_AI_MODEL", "").strip() or DEFAULT_AI_MODEL,
        )
