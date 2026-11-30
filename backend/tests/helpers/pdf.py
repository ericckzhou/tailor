"""Builds small synthetic PDFs (no TeX needed) for testing the PDF comparison code."""

from __future__ import annotations

import io

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas


def make_pdf(lines: list[str], link: str | None = None, pages: int = 1) -> bytes:
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=letter, invariant=1)
    for _ in range(pages):
        y = 720
        for line in lines:
            pdf.drawString(72, y, line)
            y -= 18
        if link:
            pdf.linkURL(link, (72, 700, 300, 740), relative=0)
        pdf.showPage()
    pdf.save()
    return buffer.getvalue()
