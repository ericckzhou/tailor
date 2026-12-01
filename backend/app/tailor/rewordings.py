"""Wordings for this one tailored resume only (e.g. Claude's), keyed by bullet id.

They are validated at the API boundary, never saved to the profile, and still
fact-checked against each bullet's claims when tailoring.
"""

from __future__ import annotations

from typing import Annotated

from pydantic import AfterValidator, Field, StringConstraints

from app.models.resume import ID_PATTERN
from app.profile.variants import normalize_wording

__all__ = ["MAX_REWORDINGS", "Rewordings", "WordingChoices"]

MAX_REWORDINGS = 60

BulletId = Annotated[str, StringConstraints(pattern=ID_PATTERN, max_length=200)]
Wording = Annotated[str, AfterValidator(normalize_wording)]
Rewordings = Annotated[dict[BulletId, Wording], Field(max_length=MAX_REWORDINGS)]

# Which saved wording (variant id) a bullet uses on this resume, instead of the best match.
VariantId = Annotated[str, StringConstraints(pattern=ID_PATTERN, max_length=200)]
WordingChoices = Annotated[dict[BulletId, VariantId], Field(max_length=MAX_REWORDINGS)]
