"""Recorded Claude extractions: tests never call Claude."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.importing.draft import Draft

IMPORTING = Path(__file__).parents[1] / "fixtures" / "importing"


def recorded(name: str) -> tuple[str, dict]:
    tex = (IMPORTING / f"{name}.tex").read_text(encoding="utf-8")
    answer = json.loads((IMPORTING / f"{name}.draft.json").read_text(encoding="utf-8"))
    return tex, answer


@pytest.fixture
def moderncv() -> tuple[str, Draft]:
    tex, answer = recorded("moderncv")
    return tex, Draft.model_validate(answer)


@pytest.fixture
def awesome() -> tuple[str, Draft]:
    tex, answer = recorded("awesome")
    return tex, Draft.model_validate(answer)
