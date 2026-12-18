import json
import urllib.error

import pytest

from app.core.config import Settings
from app.rewrite.local import LocalRewriter, parse_json_content, validate_base_url
from app.rewrite.prompt import TOOL, RewriteRequest
from app.rewrite.provider import RewriterError

URL = "http://127.0.0.1:11434/v1"


class FakeServer:
    """Records calls; answers /models and /chat/completions like Ollama's OpenAI-compatible API."""

    def __init__(self, models=("nomic-embed-text", "llama3.1:8b"), content='{"rewrites": ["A", "B"]}', error=None):
        self.models = models
        self.content = content
        self.error = error
        self.calls: list[tuple[str, str, object, float]] = []

    def __call__(self, method, url, body, timeout):
        self.calls.append((method, url, body, timeout))
        if self.error is not None:
            raise self.error
        if url.endswith("/models"):
            return {"object": "list", "data": [{"id": m} for m in self.models]}
        return {"choices": [{"message": {"role": "assistant", "content": self.content}}]}


def _request() -> RewriteRequest:
    return RewriteRequest(
        text="Built a service.", tech=(), metrics=(), scope="built", focus=(), count=2, max_chars=200
    )


def test_discovers_first_chat_model_and_sends_schema() -> None:
    server = FakeServer()
    rewriter = LocalRewriter(URL + "/", transport=server)
    assert rewriter.model == "local model"
    assert rewriter.probe() is True
    assert rewriter.model == "llama3.1:8b"  # embedding models are skipped

    assert rewriter.propose(_request()) == ("A", "B")
    method, url, body, _ = server.calls[-1]
    assert (method, url) == ("POST", f"{URL}/chat/completions")
    assert body["model"] == "llama3.1:8b"
    assert body["response_format"]["json_schema"]["schema"] == TOOL["input_schema"]
    assert "JSON schema" in body["messages"][0]["content"]
    assert body["stream"] is False


def test_configured_model_skips_discovery() -> None:
    server = FakeServer(models=())
    rewriter = LocalRewriter(URL, "qwen3:14b", transport=server)
    assert rewriter.model == "qwen3:14b"
    assert rewriter.probe() is True
    rewriter.structured("sys", "user", TOOL)
    assert server.calls[-1][2]["model"] == "qwen3:14b"


def test_unreachable_server() -> None:
    rewriter = LocalRewriter(URL, transport=FakeServer(error=urllib.error.URLError("refused")))
    assert rewriter.probe() is False
    with pytest.raises(RewriterError, match="no local model"):
        rewriter.propose(_request())


def test_server_without_models() -> None:
    rewriter = LocalRewriter(URL, transport=FakeServer(models=("nomic-embed-text",)))
    assert rewriter.probe() is False
    with pytest.raises(RewriterError, match="ollama pull"):
        rewriter.structured("sys", "user", TOOL)


def test_http_error_is_reported_without_raising_raw() -> None:
    import io

    def transport(method, url, body, timeout):
        body_bytes = io.BytesIO(json.dumps({"error": "model not found"}).encode())
        raise urllib.error.HTTPError(url, 404, "nf", {}, body_bytes)

    rewriter = LocalRewriter(URL, "x", transport=transport)
    with pytest.raises(RewriterError, match="HTTP 404: model not found"):
        rewriter.structured("sys", "user", TOOL)


def test_asks_thinking_models_not_to_think() -> None:
    # qwen3.5 and other thinking models otherwise spend the whole context reasoning and answer nothing
    server = FakeServer()
    LocalRewriter(URL, "qwen3.5:4b", transport=server).structured("sys", "user", TOOL)
    assert server.calls[-1][2]["reasoning_effort"] == "none"


def test_retries_without_reasoning_effort_when_the_server_rejects_it() -> None:
    import io

    calls: list[dict] = []

    def transport(method, url, body, timeout):
        if url.endswith("/api/version"):
            raise urllib.error.URLError("not Ollama")
        calls.append(body)
        if "reasoning_effort" in body:
            raise urllib.error.HTTPError(url, 400, "bad", {}, io.BytesIO(b'{"error": "unknown field"}'))
        return {"choices": [{"message": {"content": '{"rewrites": ["A"]}'}}]}

    assert LocalRewriter(URL, "x", transport=transport).structured("sys", "user", TOOL) == {"rewrites": ["A"]}
    assert len(calls) == 2 and "reasoning_effort" not in calls[1]


def test_empty_answer_cut_off_by_length_is_explained() -> None:
    def transport(method, url, body, timeout):
        return {"choices": [{"finish_reason": "length", "message": {"content": "", "reasoning": "Thinking..."}}]}

    with pytest.raises(RewriterError, match="ran out of room"):
        LocalRewriter(URL, "x", transport=transport).structured("sys", "user", TOOL)


def test_unexpected_answer_shape() -> None:
    def transport(method, url, body, timeout):
        return {"nope": True}

    with pytest.raises(RewriterError, match="unexpected"):
        LocalRewriter(URL, "x", transport=transport).structured("sys", "user", TOOL)


@pytest.mark.parametrize(
    "content",
    [
        '{"rewrites": ["A"]}',
        '```json\n{"rewrites": ["A"]}\n```',
        '<think>hmm {"no"}</think>\n{"rewrites": ["A"]}',
        'Sure! Here you go: {"rewrites": ["A"]} Hope that helps.',
    ],
)
def test_parse_json_content_is_lenient(content: str) -> None:
    assert parse_json_content(content) == {"rewrites": ["A"]}


@pytest.mark.parametrize("content", ["not json", None, "{broken"])
def test_parse_json_content_rejects_garbage(content) -> None:
    with pytest.raises(RewriterError):
        parse_json_content(content)


@pytest.mark.parametrize("url", ["ftp://x", "localhost:11434", ""])
def test_rejects_bad_urls(url: str) -> None:
    with pytest.raises(ValueError):
        validate_base_url(url)
    with pytest.raises(ValueError, match="TAILOR_LOCAL_LLM_URL"):
        Settings(local_llm_url=url)


def test_settings_from_env(monkeypatch) -> None:
    monkeypatch.setenv("TAILOR_AI_PROVIDER", "local")
    monkeypatch.setenv("TAILOR_LOCAL_LLM_URL", "http://127.0.0.1:1234/v1")
    monkeypatch.setenv("TAILOR_LOCAL_LLM_MODEL", "phi4")
    settings = Settings.from_env()
    assert (settings.ai_provider, settings.local_llm_url, settings.local_llm_model) == (
        "local",
        "http://127.0.0.1:1234/v1",
        "phi4",
    )


def test_model_choices_and_with_model() -> None:
    server = FakeServer(models=("nomic-embed-text", "llama3.1:8b", "qwen3:14b"))
    rewriter = LocalRewriter(URL, transport=server)
    assert rewriter.model_choices() == ()
    rewriter.probe()
    assert rewriter.model_choices() == ("llama3.1:8b", "qwen3:14b")
    other = rewriter.with_model("qwen3:14b")
    assert other.model == "qwen3:14b" and rewriter.model == "llama3.1:8b"
    assert other.model_choices() == ("llama3.1:8b", "qwen3:14b")
    other.structured("sys", "user", TOOL)
    assert server.calls[-1][2]["model"] == "qwen3:14b"


class FakeOllama:
    """Answers like Ollama: /api/version, and /api/chat with ``done_reason``."""

    def __init__(self, content='{"rewrites": ["A"]}', done_reason="stop", reject_think=False):
        self.content, self.done_reason, self.reject_think = content, done_reason, reject_think
        self.calls: list[tuple[str, str, object]] = []

    def __call__(self, method, url, body, timeout):
        import io

        self.calls.append((method, url, body))
        if url.endswith("/api/version"):
            return {"version": "0.40.19"}
        if url.endswith("/api/chat"):
            if self.reject_think and "think" in body:
                raise urllib.error.HTTPError(url, 400, "bad", {}, io.BytesIO(b'{"error": "does not support thinking"}'))
            return {"message": {"role": "assistant", "content": self.content}, "done_reason": self.done_reason}
        raise AssertionError(f"unexpected call {url}")


def test_ollama_gets_a_context_window_that_fits_the_prompt() -> None:
    # Ollama's /v1 API ignores the context size and loads models with ~4096 tokens,
    # which cut Fill missing terms' JSON off mid-way; its native chat takes num_ctx.
    server = FakeOllama()
    rewriter = LocalRewriter(URL, "qwen3.5:4b", transport=server)
    assert rewriter.structured("sys", "u" * 14_000, TOOL) == {"rewrites": ["A"]}
    method, url, body = server.calls[-1]
    assert (method, url) == ("POST", "http://127.0.0.1:11434/api/chat")
    assert body["format"] == TOOL["input_schema"]
    assert body["think"] is False and body["stream"] is False
    assert body["options"]["num_ctx"] == 16384
    rewriter.structured("sys", "user", TOOL)
    assert [c[1] for c in server.calls].count("http://127.0.0.1:11434/api/version") == 1  # asked once


def test_ollama_retries_without_think_for_models_that_reject_it() -> None:
    server = FakeOllama(reject_think=True)
    assert LocalRewriter(URL, "llama3.1:8b", transport=server).structured("sys", "user", TOOL) == {"rewrites": ["A"]}
    assert "think" not in server.calls[-1][2]


def test_answer_cut_off_mid_json_names_the_context_window() -> None:
    server = FakeOllama(content='{"rewrites": ["A", "B', done_reason="length")
    with pytest.raises(RewriterError, match="context window is full"):
        LocalRewriter(URL, "x", transport=server).structured("sys", "user", TOOL)


def test_cut_off_on_the_openai_api_names_the_context_window_too() -> None:
    def transport(method, url, body, timeout):
        return {"choices": [{"finish_reason": "length", "message": {"content": '{"rewrites": ["A'}}]}

    with pytest.raises(RewriterError, match="context window is full"):
        LocalRewriter(URL, "x", transport=transport).structured("sys", "user", TOOL)


@pytest.mark.parametrize(("chars", "size"), [(0, 8192), (12_000, 8192), (13_000, 16384), (200_000, 32768)])
def test_context_size(chars: int, size: int) -> None:
    from app.rewrite.local import context_size

    assert context_size(chars) == size


def test_separate_local_clients_share_one_inference_slot():
    import threading
    from concurrent.futures import ThreadPoolExecutor

    entered = threading.Event()
    tried_second = threading.Event()
    entered_second = threading.Event()
    release = threading.Event()

    def first(*args):
        entered.set()
        assert release.wait(3)
        return {"first": True}

    def second(*args):
        entered_second.set()
        return {"second": True}

    def call_second():
        tried_second.set()
        return LocalRewriter(URL, transport=second)._call("POST", "/chat/completions", {}, 3)

    with ThreadPoolExecutor(max_workers=2) as pool:
        one = pool.submit(LocalRewriter(URL, transport=first)._call, "POST", "/chat/completions", {}, 3)
        assert entered.wait(1)
        two = pool.submit(call_second)
        try:
            assert tried_second.wait(1)
            assert not entered_second.wait(0.10)
        finally:
            release.set()
        assert one.result(timeout=2) == {"first": True}
        assert two.result(timeout=2) == {"second": True}
