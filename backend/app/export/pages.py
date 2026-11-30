"""Read basic facts from a compiled PDF."""

from __future__ import annotations

import io

from pypdf import PdfReader

__all__ = ["page_count"]


def page_count(pdf: bytes) -> int:
    return len(PdfReader(io.BytesIO(pdf)).pages)
