import time
from unittest.mock import patch

import jwt
import pytest
from fastapi.testclient import TestClient

# Importing main loads .env, which would point the DB-backed tests in this suite
# at a developer's real database.
with patch("dotenv.load_dotenv"):
    from main import app

SECRET = "0" * 64
client = TestClient(app)

ANALYTICS_BODY = {"current_balance": 1000, "monthly_income": 500, "monthly_spending": 200}
RAG_BODY = {
    "question": "hi",
    "toolContext": {"userId": "u_1", "plaidReady": False, "now": "2026-12-16T00:00:00Z"},
}


def _token(audience, secret=SECRET, sub="u_1", issuer="wealthlens-backend", ttl=60):
    claims = {"sub": sub, "iss": issuer, "aud": audience, "exp": int(time.time()) + ttl}
    return jwt.encode(claims, secret, algorithm="HS256")


def _rag(token):
    return client.post("/rag/answer", json=RAG_BODY, headers={"x-tool-jwt": token})


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setenv("ADVISOR_TOOL_SECRET", SECRET)
    # Without this key answer_question returns a fixed message, so no LLM is called.
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)


def test_rag_accepts_a_valid_token():
    assert _rag(_token("wealthlens-ai-service")).status_code == 200


@pytest.mark.parametrize(
    "token",
    [
        "",
        "anything",
        _token("wealthlens-ai-service", secret="1" * 64),
        _token("wealthlens-ai-service", ttl=-60),
        _token("wealthlens-ai-service", issuer="someone-else"),
        _token("wealthlens-analytics"),
    ],
)
def test_rag_rejects_invalid_tokens(token):
    assert _rag(token).status_code == 401


def test_rag_rejects_a_token_for_another_user():
    assert _rag(_token("wealthlens-ai-service", sub="u_2")).status_code == 403


def test_rag_fails_closed_without_a_secret(monkeypatch):
    monkeypatch.delenv("ADVISOR_TOOL_SECRET")
    assert _rag(_token("wealthlens-ai-service")).status_code == 503


@pytest.mark.parametrize("path", ["score", "forecast", "insights", "summary", "report", "chat", "categorize"])
def test_analytics_requires_a_token(path):
    assert client.post(f"/analytics/{path}", json=ANALYTICS_BODY).status_code == 401


def test_analytics_accepts_a_valid_token():
    headers = {"authorization": f"Bearer {_token('wealthlens-analytics', sub='backend')}"}
    assert client.post("/analytics/score", json=ANALYTICS_BODY, headers=headers).status_code == 200


def test_health_stays_public():
    assert client.get("/health").status_code == 200
