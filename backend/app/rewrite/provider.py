"""Model providers that propose rewordings. Their output is never trusted as-is."""

from __future__ import annotations

import logging
import os
from typing import Any, Literal, Protocol

from app.rewrite.prompt import TOOL, RewriteRequest, system_prompt, user_prompt

__all__ = [
    "CLAUDE_MODELS",
    "DEFAULT_API_MODEL",
    "AnthropicRewriter",
    "Provider",
    "Rewriter",
    "RewriterError",
    "RewriterTimeout",
    "find_rewriter",
    "parse_rewrites",
]

log = logging.getLogger(__name__)

API_KEY_ENV = "ANTHROPIC_API_KEY"
DEFAULT_API_MODEL = "claude-opus-5-5"
# The Claude models offered in the top-right model menu, most capable first.
CLAUDE_MODELS: tuple[str, ...] = ("claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2")
TIMEOUT_SECONDS = 180.0
MAX_TOKENS = 8192

Provider = Literal["auto", "anthropic", "claude-code", "off"]


class RewriterError(RuntimeError):
    """The model could not be reached or answered in an unexpected shape."""


class RewriterTimeout(RewriterError):
    """The model did not answer in time."""


class Rewriter(Protocol):
    model: str

    def propose(self, request: RewriteRequest) -> tuple[str, ...]: ...

    def structured(self, system: str, user: str, tool: dict[str, Any]) -> Any:
        """Ask once and return the arguments the model gave ``tool``."""
        ...


def parse_rewrites(data: Any, count: int) -> tuple[str, ...]:
    """``{"rewrites": [str, ...]}`` -> at most ``count`` strings."""
    rewrites = data.get("rewrites") if isinstance(data, dict) else None
    if isinstance(rewrites, list) and all(isinstance(r, str) for r in rewrites):
        return tuple(rewrites[:count])
    raise RewriterError("the AI service returned an unexpected response")


class AnthropicRewriter:
    def __init__(self, api_key: str, model: str, *, client: Any = None) -> None:
        if client is None:
            import anthropic

            client = anthropic.Anthropic(api_key=api_key, timeout=TIMEOUT_SECONDS, max_retries=2)
        self._client = client
        self.model = model

    def model_choices(self) -> tuple[str, ...]:
        return CLAUDE_MODELS

    def with_model(self, model: str) -> AnthropicRewriter:
        """The same client asking a different model."""
        return AnthropicRewriter("", model, client=self._client)

    def propose(self, request: RewriteRequest) -> tuple[str, ...]:
        return parse_rewrites(self.structured(system_prompt(request), user_prompt(request), TOOL), request.count)

    def structured(self, system: str, user: str, tool: dict[str, Any]) -> Any:
        try:
            message = self._client.messages.create(
                model=self.model,
                max_tokens=MAX_TOKENS,
                system=system,
                messages=[{"role": "user", "content": user}],
                tools=[tool],
                tool_choice={"type": "tool", "name": tool["name"]},
            )
        except Exception as exc:  # SDK errors vary by version; never echo the request
            log.warning("rewrite request failed: %s", type(exc).__name__)
            raise RewriterError(f"the AI service request failed ({type(exc).__name__})") from exc
        for block in getattr(message, "content", None) or ():
            if getattr(block, "type", None) == "tool_use" and getattr(block, "name", None) == tool["name"]:
                return getattr(block, "input", None)
        raise RewriterError("the AI service returned an unexpected response")


def find_rewriter(provider: Provider = "auto", model: str | None = None) -> Rewriter | None:
    """The configured rewriter, or None when AI rewording is off or unavailable.

    ``auto`` prefers the Anthropic API when ``ANTHROPIC_API_KEY`` is set, and
    otherwise uses a logged-in Claude Code CLI if one is installed.
    """
    from app.rewrite.claude_code import ClaudeCodeRewriter, find_claude_cli

    if provider == "off":
        return None
    api_key = os.environ.get(API_KEY_ENV, "").strip()
    if provider in ("auto", "anthropic") and api_key:
        return AnthropicRewriter(api_key, model or DEFAULT_API_MODEL)
    if provider in ("auto", "claude-code"):
        cli = find_claude_cli(os.environ.get("TAILOR_CLAUDE_BIN") or None)
        if cli is not None:
            return ClaudeCodeRewriter(cli, model)
    return None
