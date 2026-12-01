"""Read ``KEY=VALUE`` settings from the repo's ``.env`` file.

Variables already set in the environment win, so a one-off
``$env:TAILOR_PORT = "9000"`` still overrides the file. Only the simple
format is supported: one ``KEY=VALUE`` per line, ``#`` comments, blank lines,
an optional ``export`` prefix and optional matching quotes around the value.
"""

from __future__ import annotations

import logging
import os
import re
from collections.abc import MutableMapping
from pathlib import Path

__all__ = ["DEFAULT_ENV_FILE", "load_env_file", "parse_env"]

log = logging.getLogger(__name__)

# <repo>/.env, next to .env.example; git-ignored.
DEFAULT_ENV_FILE = Path(__file__).resolve().parents[3] / ".env"
_LINE = re.compile(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$")


def _unquote(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
        return value[1:-1]
    return value.split(" #", 1)[0].strip()  # an inline comment after an unquoted value


def parse_env(text: str) -> dict[str, str]:
    """The ``KEY=VALUE`` pairs in ``text``; malformed lines are skipped with a warning."""
    values: dict[str, str] = {}
    for number, raw in enumerate(text.splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        match = _LINE.match(line)
        if match is None:
            log.warning(".env line %d is not KEY=VALUE; ignored", number)
            continue
        values[match.group(1)] = _unquote(match.group(2).strip())
    return values


def load_env_file(
    path: Path = DEFAULT_ENV_FILE, environ: MutableMapping[str, str] | None = None
) -> dict[str, str]:
    """Copy settings from ``path`` into ``environ`` (default ``os.environ``) unless already set.

    Returns the values that were applied. A missing file is not an error.
    """
    target = os.environ if environ is None else environ
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return {}
    applied = {k: v for k, v in parse_env(text).items() if k not in target}
    target.update(applied)
    return applied
