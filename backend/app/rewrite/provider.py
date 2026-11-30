"""Model providers that propose rewordings. Their output is never trusted as-is."""

from __future__ import annotations

import logging
import os
from typing import Any, Protocol

from app.rewrite.prompt import TOOL, TOOL_NAME, RewriteRequest, system_prompt, user_prompt

__all__ = ["AnthropicRewriter", "Rewriter", "RewriterError", "find_rewriter"]

log = logging.getLogger(__name__)

API_KEY_ENV = "ANTHROPIC_API_KEY"
TIMEOUT_SECONDS = 60.0
MAX_TOKENS = 2048


class RewriterError(RuntimeError):
    """The model could not be reached or answered in an unexpected shape."""


class Rewriter(Protocol):
    model: str

    def propose(self, request: RewriteRequest) -> tuple[str, ...]: ...


class AnthropicRewriter:
    def __init__(self, api_key: str, model: str, *, client: Any = None) -> None:
        if client is None:
            import anthropic

            client = anthropic.Anthropic(api_key=api_key, timeout=TIMEOUT_SECONDS, max_retries=2)
        self._client = client
        self.model = model

    def propose(self, request: RewriteRequest) -> tuple[str, ...]:
        try:
            message = self._client.messages.create(
                model=self.model,
                max_tokens=MAX_TOKENS,
                system=system_prompt(request),
                messages=[{"role": "user", "content": user_prompt(request)}],
                tools=[TOOL],
                tool_choice={"type": "tool", "name": TOOL_NAME},
            )
        except Exception as exc:  # SDK errors vary by version; never echo the request
            log.warning("rewrite request failed: %s", type(exc).__name__)
            raise RewriterError(f"the AI service request failed ({type(exc).__name__})") from exc
        return _parse(message, request.count)


def _parse(message: Any, count: int) -> tuple[str, ...]:
    for block in getattr(message, "content", None) or ():
        if getattr(block, "type", None) == "tool_use" and getattr(block, "name", None) == TOOL_NAME:
            rewrites = (getattr(block, "input", None) or {}).get("rewrites")
            if isinstance(rewrites, list) and all(isinstance(r, str) for r in rewrites):
                return tuple(rewrites[:count])
            break
    raise RewriterError("the AI service returned an unexpected response")


def find_rewriter(model: str) -> Rewriter | None:
    """An Anthropic rewriter if ``ANTHROPIC_API_KEY`` is set, else None (feature off)."""
    api_key = os.environ.get(API_KEY_ENV, "").strip()
    if not api_key:
        return None
    return AnthropicRewriter(api_key, model)
