"""AI providers for the booking assistant, with the network faked."""

import io
import json
import urllib.error

import pytest

from backend import assistant_ai
from backend.assistant_ai import OpenAICompatibleProvider, ProviderError, configured_provider

CONTEXT = {"now": "Saturday 2026-12-12 18:00", "dates": [("2026-12-12", "today"), ("2026-12-13", "tomorrow")]}


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def reply_with(content):
    return FakeResponse(json.dumps({"choices": [{"message": {"content": content}}]}).encode())


def test_provider_choice_comes_from_the_environment():
    assert configured_provider({}) is None
    groq = configured_provider({"GROQ_API_KEY": "test-key"})
    assert groq.name == "Groq" and groq.model == "openai/gpt-oss-20b" and groq.json_mode == "json_schema"
    assert groq.url == "https://api.groq.com/openai/v1/chat/completions"
    assert configured_provider({"GROQ_API_KEY": "test-key", "TUMBLE_ASSISTANT_PROVIDER": "rules"}) is None
    assert configured_provider({"GROQ_API_KEY": "k", "GROQ_MODEL": "llama-3.3-70b-versatile"}).json_mode == "json_object"

    ollama = configured_provider({
        "TUMBLE_ASSISTANT_PROVIDER": "openai_compatible",
        "TUMBLE_AI_BASE_URL": "http://localhost:11434/v1/", "TUMBLE_AI_MODEL": "llama3.2",
    })
    assert ollama.url == "http://localhost:11434/v1/chat/completions" and ollama.api_key is None
    assert configured_provider({"TUMBLE_ASSISTANT_PROVIDER": "openai_compatible"}) is None
    assert configured_provider({"TUMBLE_ASSISTANT_PROVIDER": "unknown", "GROQ_API_KEY": "k"}) is None


def test_groq_request_uses_a_strict_schema_and_maps_the_answer(monkeypatch):
    sent = {}

    def fake_urlopen(request, timeout):
        sent["url"], sent["timeout"] = request.full_url, timeout
        sent["headers"] = dict(request.header_items())
        sent["body"] = json.loads(request.data)
        return reply_with(json.dumps({
            "action": "find", "machine_type": "washer", "date": "2026-12-12",
            "earliest_hour": 20, "latest_hour": -1, "soonest": False,
        }))

    monkeypatch.setattr(assistant_ai.urllib.request, "urlopen", fake_urlopen)
    provider = configured_provider({"GROQ_API_KEY": "test-key"})
    intent = provider.interpret("book me a washer tonight after 8", CONTEXT)

    assert intent == {
        "action": "find", "machine_type": "washer", "date": "2026-12-12",
        "earliest_hour": 20, "latest_hour": None, "soonest": False,
    }
    assert sent["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert sent["headers"]["Authorization"] == "Bearer test-key"
    assert sent["headers"]["User-agent"] == "TumbleBookingAssistant/1.0"  # Not Python-urllib.
    body = sent["body"]
    assert body["model"] == "openai/gpt-oss-20b" and body["temperature"] == 0
    assert body["response_format"]["type"] == "json_schema"
    assert body["response_format"]["json_schema"]["strict"] is True
    assert "today = 2026-12-12" in body["messages"][1]["content"]
    assert '"book me a washer tonight after 8"' in body["messages"][1]["content"]


@pytest.mark.parametrize(
    "content",
    [
        "not json",
        json.dumps({"action": "book"}),
        json.dumps({"action": "find", "machine_type": "washer", "date": "tomorrow",
                    "earliest_hour": -1, "latest_hour": -1, "soonest": False}),
        json.dumps({"action": "find", "machine_type": "washer", "date": "unspecified",
                    "earliest_hour": 30, "latest_hour": -1, "soonest": False}),
    ],
)
def test_unusable_answers_raise_so_the_endpoint_falls_back(monkeypatch, content):
    monkeypatch.setattr(assistant_ai.urllib.request, "urlopen", lambda request, timeout: reply_with(content))
    with pytest.raises(ProviderError):
        configured_provider({"GROQ_API_KEY": "k"}).interpret("washer", CONTEXT)


def test_rate_limits_and_network_errors_raise_without_leaking_the_key(monkeypatch):
    def rate_limited(request, timeout):
        raise urllib.error.HTTPError(request.full_url, 429, "Too Many Requests", {}, io.BytesIO(b"{}"))

    monkeypatch.setattr(assistant_ai.urllib.request, "urlopen", rate_limited)
    with pytest.raises(ProviderError) as error:
        configured_provider({"GROQ_API_KEY": "secret-key"}).interpret("washer", CONTEXT)
    assert "429" in str(error.value) and "secret-key" not in str(error.value)

    def offline(request, timeout):
        raise urllib.error.URLError("no route")

    monkeypatch.setattr(assistant_ai.urllib.request, "urlopen", offline)
    with pytest.raises(ProviderError):
        OpenAICompatibleProvider("Test", "http://localhost:1/v1", "m").interpret("washer", CONTEXT)


def test_a_one_off_error_is_retried_once(monkeypatch):
    answer = json.dumps({"action": "help", "machine_type": "unspecified", "date": "unspecified",
                         "earliest_hour": -1, "latest_hour": -1, "soonest": False})
    calls = []

    def flaky(request, timeout):
        calls.append(1)
        if len(calls) == 1:
            body = io.BytesIO(json.dumps({"error": {"message": "Generated JSON does not match the expected schema"}}).encode())
            raise urllib.error.HTTPError(request.full_url, 400, "Bad Request", {}, body)
        return reply_with(answer)

    monkeypatch.setattr(assistant_ai.urllib.request, "urlopen", flaky)
    assert configured_provider({"GROQ_API_KEY": "k"}).interpret("hi", CONTEXT)["action"] == "help"
    assert len(calls) == 2


@pytest.mark.parametrize("status", [401, 403, 429])
def test_rate_limits_and_key_problems_are_not_retried(monkeypatch, status):
    calls = []

    def refuse(request, timeout):
        calls.append(1)
        body = io.BytesIO(json.dumps({"error": {"message": "nope for secret-key"}}).encode())
        raise urllib.error.HTTPError(request.full_url, status, "Refused", {}, body)

    monkeypatch.setattr(assistant_ai.urllib.request, "urlopen", refuse)
    with pytest.raises(ProviderError) as error:
        configured_provider({"GROQ_API_KEY": "secret-key"}).interpret("washer", CONTEXT)
    assert len(calls) == 1
    # The provider's message is logged for diagnosis, with the key removed.
    assert str(error.value) == f"Groq returned HTTP {status}: nope for <key>"
