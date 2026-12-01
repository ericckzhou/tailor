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

__all__ = [
    "CHOICE_FILE",
    "AiChoice",
    "Choice",
    "ChoiceUnavailable",
    "ModelUnavailable",
    "initial_choice",
    "load_saved",
    "load_saved_models",
]

log = logging.getLogger(__name__)

Choice = Literal["claude", "local"]
CHOICES: tuple[Choice, ...] = get_args(Choice)
LABELS: dict[Choice, str] = {"claude": "Claude", "local": "Local"}
CHOICE_FILE = "ai.json"


class ChoiceUnavailable(RuntimeError):
    """The requested AI is not configured or not reachable."""


class ModelUnavailable(ValueError):
    """The requested model is not one the chosen AI offers."""


def _read(home: Path | None) -> dict:
    if home is None:
        return {}
    try:
        data = json.loads((home / CHOICE_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def load_saved(home: Path | None) -> Choice | None:
    value = _read(home).get("provider")
    return value if value in CHOICES else None


def load_saved_models(home: Path | None) -> dict[Choice, str]:
    """The model picked in the top-right menu for each AI; one left out uses its default (e.g. TAILOR_AI_MODEL)."""
    models = _read(home).get("models")
    if not isinstance(models, dict):
        return {}
    return {c: m for c, m in models.items() if c in CHOICES and isinstance(m, str) and m.strip()}  # type: ignore[misc]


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
        models: dict[Choice, str] | None = None,
    ) -> None:
        # The backends as configured (env); a model picked in the UI swaps in a copy asking that model.
        self._defaults: dict[Choice, Rewriter | None] = {"claude": claude, "local": local}
        self._backends: dict[Choice, Rewriter | None] = dict(self._defaults)
        self._models: dict[Choice, str] = {}
        for choice, model in (models or {}).items():
            backend = self._defaults[choice]
            if backend is not None and callable(getattr(backend, "with_model", None)):
                self._backends[choice] = backend.with_model(model)  # type: ignore[union-attr]
                self._models[choice] = model
        self._active = active if active is not None and self._backends[active] is not None else None
        self._home = home
        self._lock = threading.Lock()

    def model_override(self, choice: Choice) -> str | None:
        """The model picked in the UI for ``choice``, or None for its default."""
        return self._models.get(choice)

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
            default = self._defaults[choice]
            choices = getattr(backend, "model_choices", None) if available else None
            options.append(
                {
                    "id": choice,
                    "label": LABELS[choice],
                    "available": available,
                    "model": backend.model if backend is not None and available else None,
                    "models": list(choices()) if callable(choices) else [],
                    "default_model": default.model if default is not None and available else None,
                    "model_override": self._models.get(choice),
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
            self._save()

    def select_model(self, choice: Choice, model: str | None) -> None:
        """Use ``model`` for ``choice`` from now on; None goes back to its default."""
        default = self._defaults[choice]
        if default is None or not self._available(choice):
            raise ChoiceUnavailable(_unavailable_message(choice, default))
        if model is None:
            with self._lock:
                self._backends[choice] = default
                self._models.pop(choice, None)
                self._save()
            return
        with_model = getattr(default, "with_model", None)
        choices = getattr(self._backends[choice], "model_choices", None)
        offered = tuple(choices()) if callable(choices) else ()
        if not callable(with_model) or model not in offered:
            raise ModelUnavailable(f"{LABELS[choice]} does not offer the model {model!r}")
        with self._lock:
            self._backends[choice] = with_model(model)
            self._models[choice] = model
            self._save()

    def _save(self) -> None:
        if self._home is None:
            return
        data = {"provider": self._active, "models": dict(self._models)}
        try:
            self._home.mkdir(parents=True, exist_ok=True)
            (self._home / CHOICE_FILE).write_text(json.dumps(data) + "\n", encoding="utf-8")
        except OSError as exc:  # the switch still applies for this run
            log.warning("could not save the AI choice: %s", type(exc).__name__)


def _unavailable_message(choice: Choice, backend: Rewriter | None) -> str:
    if choice == "claude":
        return "Claude is not available: install and log in to Claude Code, or set ANTHROPIC_API_KEY, then restart"
    if backend is None:
        return "the local model is turned off (TAILOR_AI_PROVIDER=off)"
    url = getattr(backend, "base_url", "the configured URL")
    return f"no local model answered at {url}: start Ollama (or LM Studio) and pull a model, e.g. `ollama pull llama3.1`"
