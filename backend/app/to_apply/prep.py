"""The prep agent: get each queued job ready to apply to, for the user to review.

For a job it tailors the page (no AI), asks for gap fills (the same call as the Tailor
tab's), drafts a cover letter when the user lets the AI read postings (``prep_letters``),
and drafts answers to the application's written questions when the job board lists them,
starred answers first. Nothing is applied or sent: every result waits for the user's review.

One worker thread prepares one job at a time, so AI use stays predictable. A step that
fails becomes a note and the others still run; a job that can't be prepared at all (no
resume, no AI) is marked failed with the reason.
"""

from __future__ import annotations

import logging
import queue as stdlib_queue
import threading
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import datetime, timezone

from app.answers.model import CustomAnswer
from app.export.naming import letter_filename
from app.letter.draft import draft_letter
from app.lexicon import default_lexicon
from app.models.resume import Resume
from app.rewrite.gaps import fill_missing_terms
from app.rewrite.provider import Rewriter, RewriterError
from app.screening.draft import MAX_QUESTIONS, JobContext, ScreeningQuestion, draft_answers
from app.tailor.fetch import FetchError
from app.tailor.plan import TailorOptions, tailor
from app.to_apply.store import JobQueue, QueueItem, QueueNotFound, summarize

__all__ = ["PrepDeps", "PrepError", "PrepWorker", "prepare", "summarize"]

log = logging.getLogger(__name__)


class PrepError(RuntimeError):
    """The job can't be prepared at all; the message says what the user needs to do."""


@dataclass(frozen=True)
class PrepDeps:
    """What preparing reads, looked up at the time each job is prepared."""

    profile: Callable[[], Resume | None]
    rewriter: Callable[[], Rewriter | None]
    saved_answers: Callable[[], tuple[CustomAnswer, ...]]
    letters: Callable[[], bool]
    questions: Callable[[str | None], tuple[str, ...]]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def prepare(item: QueueItem, deps: PrepDeps) -> dict:
    """Everything prepared for ``item``, as stored in its ``prep``. Raises PrepError when nothing can be."""
    resume = deps.profile()
    if resume is None:
        raise PrepError("Import your resume on the Profile tab first.")
    rewriter = deps.rewriter()
    if rewriter is None:
        raise PrepError("AI is off: choose Claude or a local model in the top right.")
    lexicon = default_lexicon()
    company, role = item.company or "", item.role or ""
    result = tailor(resume, item.posting, lexicon, TailorOptions())
    notes: list[str] = []
    prep: dict = {"model": rewriter.model, "gaps": [], "letter": None, "letter_checks": [], "answers": [], "notes": notes}

    try:
        prep["gaps"] = [asdict(fill) for fill in fill_missing_terms(result, rewriter, lexicon)]
    except RewriterError as exc:
        notes.append(f"Gap fills: {exc}")

    if deps.letters():
        try:
            letter, checks = draft_letter(result, resume, item.posting, company, role, rewriter, lexicon)
            prep["letter"] = letter.model_dump(mode="json")
            prep["letter_checks"] = [asdict(c) for c in checks]
            prep["letter_filename"] = letter_filename(resume.header.name, item.company)
        except RewriterError as exc:
            notes.append(f"Cover letter: {exc}")

    try:
        asked = deps.questions(item.job_url)[:MAX_QUESTIONS]
    except FetchError as exc:
        notes.append(f"Questions: {exc}")
        asked = ()
    if asked:
        questions = tuple(ScreeningQuestion(id=f"q{i}", question=q) for i, q in enumerate(asked, start=1))
        try:
            drafts = draft_answers(
                questions, resume, JobContext(company, role, item.posting), rewriter, lexicon, saved=deps.saved_answers()
            )
            prep["answers"] = [{"question": q.question, **asdict(d)} for q, d in zip(questions, drafts, strict=True)]
        except RewriterError as exc:
            notes.append(f"Answers: {exc}")

    prep["prepared_at"] = _now()
    return prep


class PrepWorker:
    """Prepares queued jobs one at a time. With ``background=False`` nothing runs until ``drain``
    is called, which tests use; the app runs it on a daemon thread."""

    def __init__(self, queue: JobQueue, deps: PrepDeps, *, background: bool = True) -> None:
        self._queue = queue
        self._deps = deps
        self._background = background
        self._todo: stdlib_queue.Queue[str] = stdlib_queue.Queue()
        self._thread: threading.Thread | None = None
        self._start_lock = threading.Lock()

    def enqueue(self, item_id: str) -> None:
        """Mark the job waiting and line it up; a job already lined up is prepared again, once."""
        self._queue.set_prep(item_id, "waiting", None)
        self._todo.put(item_id)
        self._start()

    def resume(self) -> None:
        """Line up the jobs whose prep never finished (the app stopped while they waited)."""
        for item_id in self._queue.pending_prep():
            self.enqueue(item_id)

    def drain(self) -> None:
        """Prepare every job lined up, here and now (when not in the background)."""
        while True:
            try:
                item_id = self._todo.get_nowait()
            except stdlib_queue.Empty:
                return
            self._run(item_id)

    def _start(self) -> None:
        if not self._background:
            return
        with self._start_lock:
            if self._thread is None or not self._thread.is_alive():
                self._thread = threading.Thread(target=self._loop, name="tailor-prep", daemon=True)
                self._thread.start()

    def _loop(self) -> None:
        while True:
            self._run(self._todo.get())

    def _run(self, item_id: str) -> None:
        try:
            item = self._queue.get(item_id)
            if item.applied or item.prep_status != "waiting":
                return  # applied meanwhile, or already prepared from an earlier place in line
            self._queue.set_prep(item_id, "preparing", None)
            # Saved only if still "preparing": an edit or "Prepare again" meanwhile set it back to
            # waiting, and this prep is for what the job was before.
            try:
                self._queue.set_prep(item_id, "ready", prepare(item, self._deps), only_from="preparing")
            except PrepError as exc:
                self._queue.set_prep(item_id, "failed", {"error": str(exc)}, only_from="preparing")
            except Exception:  # noqa: BLE001 - one job's failure must not stop the worker
                log.exception("preparing %s failed", item_id)
                failed = {"error": "Something went wrong preparing this job. Try again."}
                self._queue.set_prep(item_id, "failed", failed, only_from="preparing")
        except QueueNotFound:
            return  # removed meanwhile
