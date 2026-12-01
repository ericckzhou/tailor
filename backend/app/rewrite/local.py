"""Reword with a local model behind an OpenAI-compatible API (Ollama, LM Studio, llama.cpp).

Nothing leaves the machine unless the configured URL points elsewhere. The
answer is requested as JSON matching the tool's schema; models that ignore
``response_format`` still get the schema in the system prompt, and their
output is parsed leniently (code fences and ``<think>`` blocks are stripped).
"""

from __future__ import annotations

import json
import logging
import re
import urllib.error
import urllib.request
from collections.abc import Callable
from typing import Any
from urllib.parse import urlparse

from app.core.config import DEFAULT_LOCAL_LLM_URL as DEFAULT_LOCAL_URL
from app.rewrite.prompt import TOOL, RewriteRequest, system_prompt, user_prompt
from app.rewrite.provider import RewriterError, parse_rewrites

__all__ = ["DEFAULT_LOCAL_URL", "LocalRewriter", "validate_base_url"]

log = logging.getLogger(__name__)

PROBE_TIMEOUT_SECONDS = 2.0
TIMEOUT_SECONDS = 600.0  # local models on a laptop can be slow
UNRESOLVED_LABEL = "local model"
_MAX_ERROR_CHARS = 300
_THINK = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
_FENCE = re.compile(r"^```(?:json)?\s*(.*?)\s*```$", re.DOTALL)

# (method, url, json body or None, timeout) -> parsed JSON response
Transport = Callable[[str, str, Any, float], Any]


def validate_base_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError(f"TAILOR_LOCAL_LLM_URL must be an http(s) URL, got {url!r}")
    return url.rstrip("/")


def _urllib_transport(method: str, url: str, body: Any, timeout: float) -> Any:
    data = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(url, data=data, method=method, headers=headers)
    # No proxies: a local server must never be reached through HTTP(S)_PROXY.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def _http_error_message(exc: urllib.error.HTTPError) -> str:
    try:
        body = json.loads(exc.read().decode("utf-8", "replace"))
    except (ValueError, OSError):
        body = None
    error = body.get("error") if isinstance(body, dict) else None
    detail = error.get("message") if isinstance(error, dict) else error
    text = f"HTTP {exc.code}: {detail}" if isinstance(detail, str) and detail else f"HTTP {exc.code}"
    return text[:_MAX_ERROR_CHARS]


def parse_json_content(content: Any) -> Any:
    """The JSON object in a chat answer, tolerating think blocks and code fences."""
    if not isinstance(content, str):
        raise RewriterError("the local model returned an unexpected response")
    text = _THINK.sub("", content).strip()
    fenced = _FENCE.match(text)
    if fenced:
        text = fenced.group(1)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        start, end = text.find("{"), text.rfind("}")
        if 0 <= start < end:
            try:
                return json.loads(text[start : end + 1])
            except json.JSONDecodeError:
                pass
    raise RewriterError("the local model did not answer with valid JSON; try a larger model")


class LocalRewriter:
    def __init__(
        self,
        base_url: str = DEFAULT_LOCAL_URL,
        model: str | None = None,
        *,
        transport: Transport = _urllib_transport,
    ) -> None:
        self.base_url = validate_base_url(base_url)
        self._configured_model = model
        self._discovered_model: str | None = None
        self._listed: tuple[str, ...] = ()  # chat models the server listed at the last probe
        self._transport = transport

    @property
    def model(self) -> str:
        return self._configured_model or self._discovered_model or UNRESOLVED_LABEL

    def _call(self, method: str, path: str, body: Any, timeout: float) -> Any:
        url = f"{self.base_url}{path}"
        try:
            return self._transport(method, url, body, timeout)
        except urllib.error.HTTPError as exc:
            raise RewriterError(f"the local model server refused the request ({_http_error_message(exc)})") from exc
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            log.info("local model server unreachable: %s", type(exc).__name__)
            raise RewriterError(f"no local model server answered at {self.base_url}; is Ollama running?") from exc
        except ValueError as exc:  # invalid JSON from the server
            raise RewriterError("the local model server returned an unexpected response") from exc

    def probe(self) -> bool:
        """True when the server answers and a model is known (configured or the first one it lists)."""
        try:
            listing = self._call("GET", "/models", None, PROBE_TIMEOUT_SECONDS)
        except RewriterError:
            return False
        data = listing.get("data") if isinstance(listing, dict) else None
        ids = [m.get("id") for m in data or () if isinstance(m, dict) and isinstance(m.get("id"), str)]
        self._listed = tuple(i for i in ids if "embed" not in i.lower())
        if self._configured_model:
            return True
        self._discovered_model = self._listed[0] if self._listed else None
        return self._discovered_model is not None

    def model_choices(self) -> tuple[str, ...]:
        """The chat models the server listed when last probed."""
        return self._listed

    def with_model(self, model: str) -> LocalRewriter:
        other = LocalRewriter(self.base_url, model, transport=self._transport)
        other._listed = self._listed
        return other

    def _require_model(self) -> str:
        if self._configured_model:
            return self._configured_model
        if self._discovered_model is None and not self.probe():
            raise RewriterError(
                f"no local model is available at {self.base_url}; pull one (e.g. `ollama pull llama3.1`) "
                "or set TAILOR_LOCAL_LLM_MODEL"
            )
        assert self._discovered_model is not None
        return self._discovered_model

    def propose(self, request: RewriteRequest) -> tuple[str, ...]:
        return parse_rewrites(self.structured(system_prompt(request), user_prompt(request), TOOL), request.count)

    def structured(self, system: str, user: str, tool: dict[str, Any]) -> Any:
        model = self._require_model()
        schema = tool["input_schema"]
        instructions = (
            f"{system}\n\nAnswer with only a JSON object (no prose, no code fences) matching this JSON schema:\n"
            f"{json.dumps(schema, separators=(',', ':'))}"
        )
        body = {
            "model": model,
            "messages": [{"role": "system", "content": instructions}, {"role": "user", "content": user}],
            "response_format": {"type": "json_schema", "json_schema": {"name": tool["name"], "schema": schema}},
            "temperature": 0.4,
            "stream": False,
            # Thinking models (qwen3.5, deepseek-r1, ...) otherwise reason until the context runs out
            # and answer nothing; the hard rules are spelled out, so they need no deliberation.
            "reasoning_effort": "none",
        }
        try:
            answer = self._call("POST", "/chat/completions", body, TIMEOUT_SECONDS)
        except RewriterError as exc:
            if "HTTP 400" not in str(exc):
                raise
            # A server that rejects the field: ask again without it.
            body = {k: v for k, v in body.items() if k != "reasoning_effort"}
            answer = self._call("POST", "/chat/completions", body, TIMEOUT_SECONDS)
        try:
            choice = answer["choices"][0]
            content = choice["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise RewriterError("the local model server returned an unexpected response") from exc
        if not (isinstance(content, str) and content.strip()) and choice.get("finish_reason") == "length":
            raise RewriterError(
                "the local model ran out of room before answering (it may have spent it all thinking); "
                "try another model or give it a larger context window"
            )
        return parse_json_content(content)
