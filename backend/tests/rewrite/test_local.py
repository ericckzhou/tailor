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

    err = urllib.error.HTTPError(URL, 404, "nf", {}, io.BytesIO(json.dumps({"error": "model not found"}).encode()))
    rewriter = LocalRewriter(URL, "x", transport=FakeServer(error=err))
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
