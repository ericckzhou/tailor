"""Which AI rewords: Claude (API key or Claude Code CLI) or a local model. Switchable at runtime.

The choice is saved under the tailor home so it survives a restart.
"""

from __future__ import annotations

import json
import logging
import threading
from pathlib import Path
from typing import Literal, get_args

from app.rewrite.local import LocalRewriter
from app.rewrite.provider import Rewriter

__all__ = ["CHOICE_FILE", "AiChoice", "Choice", "ChoiceUnavailable", "initial_choice"]

log = logging.getLogger(__name__)

Choice = Literal["claude", "local"]
CHOICES: tuple[Choice, ...] = get_args(Choice)
LABELS: dict[Choice, str] = {"claude": "Claude", "local": "Local"}
CHOICE_FILE = "ai.json"


class ChoiceUnavailable(RuntimeError):
    """The requested AI is not configured or not reachable."""


def load_saved(home: Path | None) -> Choice | None:
    if home is None:
        return None
    try:
        data = json.loads((home / CHOICE_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    value = data.get("provider") if isinstance(data, dict) else None
    return value if value in CHOICES else None


def initial_choice(provider: str, saved: Choice | None, claude: Rewriter | None, local: Rewriter | None) -> Choice | None:
    """The saved choice wins; else ``TAILOR_AI_PROVIDER``; else Claude when available, then local."""
    configured = {"claude": claude, "local": local}
    if saved is not None and configured[saved] is not None:
        return saved
    if provider == "local" and local is not None:
        return "local"
    if claude is not None:
        return "claude"
    return "local" if local is not None else None


class AiChoice:
    def __init__(
        self,
        claude: Rewriter | None,
        local: LocalRewriter | Rewriter | None,
        active: Choice | None,
        *,
        home: Path | None = None,
    ) -> None:
        self._backends: dict[Choice, Rewriter | None] = {"claude": claude, "local": local}
        self._active = active if active is not None and self._backends[active] is not None else None
        self._home = home
        self._lock = threading.Lock()

    @property
    def active(self) -> Choice | None:
        return self._active

    def current(self) -> Rewriter | None:
        return self._backends[self._active] if self._active else None

    def _available(self, choice: Choice) -> bool:
        backend = self._backends[choice]
        if backend is None:
            return False
        probe = getattr(backend, "probe", None)
        return bool(probe()) if callable(probe) else True

    def status(self) -> dict:
        options = []
        for choice in CHOICES:
            backend = self._backends[choice]
            available = self._available(choice)
            options.append(
                {
                    "id": choice,
                    "label": LABELS[choice],
                    "available": available,
                    "model": backend.model if backend is not None and available else None,
                }
            )
        active = next((o for o in options if o["id"] == self._active), None)
        return {
            "available": bool(active and active["available"]),
            "model": active["model"] if active else None,
            "provider": self._active,
            "providers": options,
        }

    def select(self, choice: Choice) -> None:
        if not self._available(choice):
            raise ChoiceUnavailable(_unavailable_message(choice, self._backends[choice]))
        with self._lock:
            self._active = choice
            self._save(choice)

    def _save(self, choice: Choice) -> None:
        if self._home is None:
            return
        try:
            self._home.mkdir(parents=True, exist_ok=True)
            (self._home / CHOICE_FILE).write_text(json.dumps({"provider": choice}) + "\n", encoding="utf-8")
        except OSError as exc:  # the switch still applies for this run
            log.warning("could not save the AI choice: %s", type(exc).__name__)


def _unavailable_message(choice: Choice, backend: Rewriter | None) -> str:
    if choice == "claude":
        return "Claude is not available: install and log in to Claude Code, or set ANTHROPIC_API_KEY, then restart"
    if backend is None:
        return "the local model is turned off (TAILOR_AI_PROVIDER=off)"
    url = getattr(backend, "base_url", "the configured URL")
    return f"no local model answered at {url}: start Ollama (or LM Studio) and pull a model, e.g. `ollama pull llama3.1`"
