"""FastAPI application factory and local entry point."""

from __future__ import annotations

import os
import secrets
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from starlette.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app import __version__
from app.agent.router import agent_pairing, router as agent_router
from app.answers.router import router as answers_router
from app.answers.store import AnswerStore
from app.core.config import Settings
from app.core.security import GuardMiddleware, GuardPolicy
from app.export.archive import ApplicationArchive
from app.export.attempts import ApplicationAttempts
from app.export.router import router as export_router
from app.export.store import StorageNotReady
from app.extension.captures import CaptureBox
from app.extension.pairing import PairingStore
from app.extension.router import ext_router, ui_router as extension_router
from app.letter.router import router as letter_router
from app.importing.router import router as importing_router
from app.latex.compile import Compiler, find_compiler
from app.preferences.router import router as preferences_router
from app.preferences.store import PreferencesStore
from app.profile.editing import router as editing_router
from app.profile.entries_router import router as entries_router
from app.profile.router import router as profile_router
from app.profile.store import ProfileCorruptError, ProfileStore
from app.rewrite.choice import AiChoice, initial_choice, load_saved, load_saved_models
from app.rewrite.claude_code import ClaudeCodeRewriter, find_claude_cli
from app.rewrite.local import LocalRewriter
from app.rewrite.provider import Rewriter, find_rewriter
from app.rewrite.router import router as rewrite_router
from app.suggestions.router import router as suggestions_router
from app.tailor.fetch import PostingFetcher
from app.tailor.router import router as tailor_router
from app.to_apply.router import router as queue_router
from app.to_apply.prep import PrepDeps, PrepWorker
from app.to_apply.store import JobQueue

__all__ = ["create_app", "main"]

_DEFAULT = object()
_SECURITY_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
    # The UI loads only its own bundled files; PDFs are previewed from blob: URLs.
    "content-security-policy": (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; frame-src blob:; object-src 'none'; connect-src 'self'; "
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    ),
}


def create_app(
    settings: Settings | None = None,
    compiler: Compiler | None | object = _DEFAULT,
    rewriter: Rewriter | None | object = _DEFAULT,
    local: Rewriter | None | object = _DEFAULT,
    extractor: object = _DEFAULT,
    background_prep: bool = False,
) -> FastAPI:
    """Build the app.

    ``compiler=None`` disables PDF checks; omit it to auto-detect pdflatex.
    ``rewriter`` is the Claude backend: ``None`` disables it; omit it to pick
    one from settings (Anthropic API key, else a logged-in Claude Code CLI).
    ``local`` is the local-model backend: omit it to use the configured
    OpenAI-compatible server, unless ``rewriter`` was given (then it is off).
    ``extractor`` reads non-Jake resumes for AI import: ``None`` disables it;
    omit it to use a logged-in Claude Code CLI (off when ``rewriter`` was given).
    ``background_prep`` prepares queued jobs on a worker thread, picking up any left
    unfinished; off, they wait until ``app.state.prep.drain()`` (tests).
    """
    settings = settings or Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        await run_in_threadpool(app.state.attempts.recover)
        yield

    app = FastAPI(title="tailor", version=__version__, docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.settings = settings
    app.state.store = ProfileStore(settings.home)
    app.state.applications = ApplicationArchive(settings.home)
    app.state.attempts = ApplicationAttempts(app.state.applications)
    app.state.preferences = PreferencesStore(settings.home)
    app.state.answers = AnswerStore(settings.home)
    app.state.queue = JobQueue(settings.home)
    app.state.pairing = PairingStore(settings.home)
    app.state.agent_pairing = agent_pairing(settings.home)
    app.state.captures = CaptureBox()
    app.state.compiler = find_compiler() if compiler is _DEFAULT else compiler
    app.state.ai = _ai_choice(settings, rewriter, local)
    app.state.extractor = _extractor(settings, rewriter) if extractor is _DEFAULT else extractor
    app.state.import_key = secrets.token_bytes(32)  # signs extracted drafts; new on every start
    app.state.posting_fetcher = PostingFetcher()
    app.state.prep = PrepWorker(app.state.queue, _prep_deps(app), background=background_prep)
    if background_prep:
        app.state.prep.resume()

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        for key, value in _SECURITY_HEADERS.items():
            response.headers.setdefault(key, value)
        return response

    @app.exception_handler(StorageNotReady)
    async def storage_not_ready(_: Request, exc: StorageNotReady) -> JSONResponse:
        return JSONResponse({"detail": str(exc)}, status_code=503)

    @app.exception_handler(ProfileCorruptError)
    async def corrupt_profile(_: Request, exc: ProfileCorruptError) -> JSONResponse:
        return JSONResponse({"detail": str(exc)}, status_code=500)

    @app.get("/api/health")
    def health() -> dict:
        return {"status": "ok"}

    app.include_router(profile_router)
    app.include_router(importing_router)
    app.include_router(editing_router)
    app.include_router(entries_router)
    app.include_router(export_router)
    app.include_router(tailor_router)
    app.include_router(rewrite_router)
    app.include_router(letter_router)
    app.include_router(preferences_router)
    app.include_router(answers_router)
    app.include_router(queue_router)
    app.include_router(suggestions_router)
    app.include_router(extension_router)
    app.include_router(agent_router)
    app.include_router(ext_router)
    if settings.ui_dir is not None and (settings.ui_dir / "index.html").is_file():
        # Mounted last, so every /api route above takes precedence.
        app.mount("/", StaticFiles(directory=settings.ui_dir, html=True), name="ui")
    # Added last so it runs first, before any routing or body parsing.
    policy = GuardPolicy.for_port(
        settings.port, dev=settings.dev,
        extension_token=app.state.pairing.verify, agent_token=app.state.agent_pairing.verify,
    )
    app.add_middleware(GuardMiddleware, policy=policy)
    return app


def _ai_choice(settings: Settings, rewriter: object, local: object) -> AiChoice:
    provider = settings.ai_provider
    claude_given = rewriter is not _DEFAULT
    if not claude_given:
        claude_provider = provider if provider in ("anthropic", "claude-code", "off") else "auto"
        rewriter = find_rewriter(claude_provider, settings.ai_model)  # type: ignore[arg-type]
    if local is _DEFAULT:
        # Tests that inject a Claude backend never reach for a real local server.
        configured = provider != "off" and not claude_given
        local = LocalRewriter(settings.local_llm_url, settings.local_llm_model) if configured else None
    claude: Rewriter | None = rewriter  # type: ignore[assignment]
    local_rewriter: Rewriter | None = local  # type: ignore[assignment]
    active = initial_choice(provider, load_saved(settings.home), claude, local_rewriter)
    models = load_saved_models(settings.home)
    return AiChoice(claude, local_rewriter, active, home=settings.home, models=models)


def _extractor(settings: Settings, rewriter: object) -> ClaudeCodeRewriter | None:
    """AI import always runs through the Claude Code CLI, whichever backend rewording uses."""
    if settings.ai_provider == "off" or rewriter is not _DEFAULT:
        return None
    cli = find_claude_cli(os.environ.get("TAILOR_CLAUDE_BIN") or None)
    return ClaudeCodeRewriter(cli, settings.ai_model) if cli is not None else None


def _prep_deps(app: FastAPI) -> PrepDeps:
    """What the prep agent reads, looked up when each job is prepared (the AI may be switched meanwhile)."""
    state = app.state
    return PrepDeps(
        profile=lambda: state.store.load(),
        rewriter=lambda: state.ai.current(),
        saved_answers=lambda: state.answers.load().custom,
        letters=lambda: state.preferences.load().prep_letters,
        questions=lambda url: state.posting_fetcher.questions(url),
    )


def main() -> None:
    import uvicorn

    from app.core.dotenv import load_env_file

    load_env_file()  # <repo>/.env; variables already set in the shell win
    settings = Settings.from_env()
    uvicorn.run(create_app(settings, background_prep=True), host="127.0.0.1", port=settings.port, log_level="info")


if __name__ == "__main__":
    main()
