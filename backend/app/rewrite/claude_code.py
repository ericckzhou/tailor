"""Reword through the local Claude Code CLI, using its login instead of an API key.

The CLI runs headless and isolated: no tools, no user/project settings (so
no hooks or plugins), no MCP servers, no saved session, in an empty temp
directory. The prompt goes in on stdin, never on the command line.
"""

from __future__ import annotations

import json
import logging
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

from app.rewrite.prompt import TOOL, RewriteRequest, system_prompt, user_prompt
from app.rewrite.provider import CLAUDE_MODELS, RewriterError, RewriterTimeout, parse_rewrites

__all__ = ["DEFAULT_LABEL", "ClaudeCodeRewriter", "find_claude_cli"]

log = logging.getLogger(__name__)

TIMEOUT_SECONDS = 300
DEFAULT_LABEL = "Claude Code (default model)"
_MAX_ERROR_CHARS = 300

Runner = Callable[..., subprocess.CompletedProcess]


def find_claude_cli(override: str | None = None) -> Path | None:
    """The Claude Code executable, or None if it is not installed.

    On Windows the npm install puts a ``claude.cmd`` shim on PATH; batch files
    mangle quoted arguments, so the native ``claude.exe`` behind it is used.
    """
    found = override or shutil.which("claude")
    if not found:
        return None
    path = Path(found)
    if path.suffix.lower() in {".cmd", ".bat"}:
        native = path.parent / "node_modules" / "@anthropic-ai" / "claude-code" / "bin" / "claude.exe"
        return native if native.is_file() else None
    return path if path.is_file() else None


class ClaudeCodeRewriter:
    def __init__(self, executable: Path, model: str | None = None, *, run: Runner = subprocess.run) -> None:
        self.executable = executable
        self._model = model
        self._run = run
        self.model = model or DEFAULT_LABEL

    def model_choices(self) -> tuple[str, ...]:
        return CLAUDE_MODELS

    def with_model(self, model: str) -> ClaudeCodeRewriter:
        return ClaudeCodeRewriter(self.executable, model, run=self._run)

    def _args(self, system: str, tool: dict[str, Any]) -> list[str]:
        args = [
            str(self.executable),
            "--print",
            "--output-format", "json",
            "--json-schema", json.dumps(tool["input_schema"], separators=(",", ":")),
            "--system-prompt", system,
            "--tools", "",
            "--setting-sources", "",
            "--strict-mcp-config",
            "--disable-slash-commands",
            "--no-session-persistence",
        ]  # fmt: skip
        if self._model:
            args += ["--model", self._model]
        return args

    def propose(self, request: RewriteRequest) -> tuple[str, ...]:
        return parse_rewrites(self.structured(system_prompt(request), user_prompt(request), TOOL), request.count)

    def structured(self, system: str, user: str, tool: dict[str, Any]) -> Any:
        try:
            with tempfile.TemporaryDirectory(prefix="tailor-claude-") as workdir:
                completed = self._run(
                    self._args(system, tool),
                    input=user,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    cwd=workdir,
                    timeout=TIMEOUT_SECONDS,
                    check=False,
                )
        except subprocess.TimeoutExpired as exc:
            raise RewriterTimeout(f"Claude Code did not answer within {TIMEOUT_SECONDS}s") from exc
        except OSError as exc:
            raise RewriterError(f"could not start Claude Code ({type(exc).__name__})") from exc
        return _parse_output(completed)


def _parse_output(completed: subprocess.CompletedProcess) -> Any:
    try:
        output: Any = json.loads(completed.stdout or "")
    except json.JSONDecodeError:
        log.warning("Claude Code exited %s without JSON output", completed.returncode)
        raise RewriterError(f"Claude Code failed (exit {completed.returncode}); is it logged in?") from None
    if not isinstance(output, dict):
        raise RewriterError("Claude Code returned an unexpected response")
    if output.get("is_error") or completed.returncode != 0:
        message = str(output.get("result") or f"exit {completed.returncode}")[:_MAX_ERROR_CHARS]
        raise RewriterError(f"Claude Code failed: {message}")
    return output.get("structured_output")
