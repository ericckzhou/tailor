import json
import subprocess
from pathlib import Path

import pytest

from app.latex.importer import import_resume
from app.profile.variants import find_bullet
from app.rewrite.claude_code import DEFAULT_LABEL, ClaudeCodeRewriter, find_claude_cli
from app.rewrite.prompt import RewriteRequest, build_request
from app.rewrite.provider import RewriterError


@pytest.fixture(scope="module")
def request_(sample_tex: str) -> RewriteRequest:
    resume = import_resume(sample_tex, approved_at="2026-11-30")
    return build_request(find_bullet(resume, "b.acme-analytics.1"), ("FastAPI",), 2)


class FakeRun:
    def __init__(self, stdout: str = "", returncode: int = 0, error: Exception | None = None) -> None:
        self.stdout, self.returncode, self.error = stdout, returncode, error
        self.calls: list[tuple[list[str], dict]] = []

    def __call__(self, args, **kwargs):
        self.calls.append((args, kwargs))
        if self.error:
            raise self.error
        return subprocess.CompletedProcess(args, self.returncode, self.stdout, "")


def ok(rewrites) -> str:
    return json.dumps({"type": "result", "is_error": False, "result": "text", "structured_output": {"rewrites": rewrites}})


def test_runs_isolated_with_prompt_on_stdin(request_: RewriteRequest) -> None:
    run = FakeRun(ok(["a", "b", "c"]))
    rewriter = ClaudeCodeRewriter(Path("claude.exe"), run=run)
    assert rewriter.propose(request_) == ("a", "b")
    assert rewriter.model == DEFAULT_LABEL
    args, kwargs = run.calls[0]
    for flag in ("--print", "--json-schema", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands"):
        assert flag in args
    assert args[args.index("--tools") + 1] == ""
    assert args[args.index("--setting-sources") + 1] == ""
    assert "--model" not in args
    # Bullet text travels on stdin only, never in the argument list.
    assert request_.text in kwargs["input"]
    assert not any(request_.text in a for a in args)
    assert Path(kwargs["cwd"]).name.startswith("tailor-claude-")


def test_explicit_model_is_passed(request_: RewriteRequest) -> None:
    run = FakeRun(ok(["a"]))
    rewriter = ClaudeCodeRewriter(Path("claude.exe"), "claude-sonnet-x", run=run)
    rewriter.propose(request_)
    args = run.calls[0][0]
    assert args[args.index("--model") + 1] == "claude-sonnet-x" and rewriter.model == "claude-sonnet-x"


@pytest.mark.parametrize(
    ("run", "message"),
    [
        (FakeRun("not json", returncode=1), "is it logged in"),
        (FakeRun(json.dumps({"is_error": True, "result": "API Error: 400 model not supported"})), "model not supported"),
        (FakeRun(json.dumps({"is_error": False, "structured_output": {"rewrites": "x"}})), "unexpected"),
        (FakeRun(json.dumps([1])), "unexpected"),
        (FakeRun(error=subprocess.TimeoutExpired("claude", 180)), "did not answer"),
        (FakeRun(error=FileNotFoundError()), "could not start"),
    ],
)
def test_failures_become_rewriter_errors(request_: RewriteRequest, run: FakeRun, message: str) -> None:
    with pytest.raises(RewriterError, match=message):
        ClaudeCodeRewriter(Path("claude.exe"), run=run).propose(request_)


def test_find_claude_cli(tmp_path: Path, monkeypatch) -> None:
    exe = tmp_path / "claude.exe"
    exe.write_bytes(b"")
    assert find_claude_cli(str(exe)) == exe
    assert find_claude_cli(str(tmp_path / "nope.exe")) is None

    # An npm .cmd shim resolves to the native exe behind it, never to the batch file.
    shim = tmp_path / "npm" / "claude.cmd"
    native = tmp_path / "npm" / "node_modules" / "@anthropic-ai" / "claude-code" / "bin" / "claude.exe"
    native.parent.mkdir(parents=True)
    shim.write_text("@echo off", encoding="utf-8")
    assert find_claude_cli(str(shim)) is None
    native.write_bytes(b"")
    assert find_claude_cli(str(shim)) == native

    monkeypatch.setattr("shutil.which", lambda name: None)
    assert find_claude_cli() is None


def test_with_model_asks_that_model(request_: RewriteRequest) -> None:
    run = FakeRun(ok(["a"]))
    base = ClaudeCodeRewriter(Path("claude.exe"), run=run)
    assert "claude-opus-5-5" in base.model_choices()
    picked = base.with_model("claude-haiku-5-5")
    assert base.model == DEFAULT_LABEL and picked.model == "claude-haiku-5-5"
    picked.propose(request_)
    args = run.calls[0][0]
    assert args[args.index("--model") + 1] == "claude-haiku-5-5"
