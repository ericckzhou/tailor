"""Start a temporary, synthetic Tailor instance for the Playwright extension fixtures."""
import hashlib
import io
import socket
import sys
from pathlib import Path

import uvicorn
from reportlab.pdfgen import canvas

from app.core.config import Settings
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore


def fixture_pdf(tex):
    stream = io.BytesIO()
    pdf = canvas.Canvas(stream, invariant=True)
    pdf.drawString(72, 720, "Synthetic Tailor browser fixture")
    pdf.drawString(72, 700, hashlib.sha256(tex.encode()).hexdigest())
    pdf.save()
    return stream.getvalue()


home = Path(sys.argv[1])
ProfileStore(home).save(import_resume(Path("tests/fixtures/sample_resume.tex").read_text(encoding="utf-8"), approved_at="2026-12-01"))
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
    app = create_app(Settings(home=home, port=port), compiler=fixture_pdf, rewriter=None, local=None)
    print(f"PORT={port}", flush=True)
    uvicorn.Server(uvicorn.Config(app, log_level="warning")).run(sockets=[listener])
