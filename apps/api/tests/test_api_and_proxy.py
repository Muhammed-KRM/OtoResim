"""FastAPI uç noktaları, Correlation-ID ve mock'lu Antigravity Proxy istemci testleri."""

import base64

import httpx
import pytest
from api.db.engine import get_db_session
from api.db.log_repository import LogRepository
from api.main import create_app
from api.providers.antigravity_proxy import AntigravityProxyClient
from httpx import ASGITransport, AsyncClient


@pytest.mark.asyncio
async def test_proxy_client_with_mock_transport_and_retry(db_session_factory) -> None:
    attempts = {"count": 0}
    sample_png = b"\x89PNG\r\n\x1a\nFAKE"

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "gemini-4-hydrogen-xhigh"},
                        {"id": "gemini-4-neon-medium"},
                    ]
                },
            )
        if request.url.path.endswith("/chat/completions"):
            attempts["count"] += 1
            if attempts["count"] == 1:
                return httpx.Response(503, json={"error": "temporary"})
            return httpx.Response(
                200,
                json={"choices": [{"message": {"role": "assistant", "content": "Onay"}}]},
            )
        if request.url.path.endswith(":generateContent"):
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "inlineData": {
                                            "mimeType": "image/png",
                                            "data": base64.b64encode(sample_png).decode("ascii"),
                                        }
                                    }
                                ]
                            }
                        }
                    ]
                },
            )
        return httpx.Response(404)

    repo = LogRepository(session_factory=db_session_factory)
    client = AntigravityProxyClient(
        base_url="http://127.0.0.1:8045/v1",
        api_key="sk-testkey123456",
        transport=httpx.MockTransport(handler),
        log_repo=repo,
    )

    assert await client.check_health() is True
    assert await client.list_models() == [
        "gemini-4-hydrogen-xhigh",
        "gemini-4-neon-medium",
    ]
    chat_res = await client.chat_completions([{"role": "user", "content": "Merhaba"}])
    assert chat_res["choices"][0]["message"]["content"] == "Onay"
    assert attempts["count"] == 2

    img_res = await client.generate_image("Glowing sword")
    assert img_res.image_bytes == sample_png
    assert img_res.mime_type == "image/png"


@pytest.mark.asyncio
async def test_health_and_logs_endpoints(db_session_factory, monkeypatch) -> None:
    app = create_app()

    async def override_db():
        async with db_session_factory() as session:
            yield session

    async def fake_health(_self) -> bool:
        return True

    async def fake_list_models(_self) -> list[str]:
        return ["gemini-4-hydrogen-xhigh", "gemini-4-neon-medium", "gemini-3.1-flash-image"]

    monkeypatch.setattr(AntigravityProxyClient, "check_health", fake_health)
    monkeypatch.setattr(AntigravityProxyClient, "list_models", fake_list_models)
    monkeypatch.setattr(
        "api.routers.logs_router.LogRepository", lambda: LogRepository(db_session_factory)
    )
    app.dependency_overrides[get_db_session] = override_db

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        h_resp = await ac.get("/api/health", headers={"X-Correlation-ID": "cid-health-1"})
        assert h_resp.status_code == 200
        assert h_resp.headers["X-Correlation-ID"] == "cid-health-1"
        assert h_resp.json()["dbConnected"] is True
        assert h_resp.json()["proxyReachable"] is True

        err_resp = await ac.post(
            "/api/logs/client-error",
            headers={"X-Correlation-ID": "cid-ui-1"},
            json={
                "error_type": "SkiaError",
                "message": "Token sk-1234567890abcdef sizdi",
                "context_vars": {"tool": "pen"},
            },
        )
        assert err_resp.status_code == 200
        assert err_resp.json()["correlationId"] == "cid-ui-1"

        recent_resp = await ac.get("/api/logs/recent?limit=10")
        assert recent_resp.status_code == 200
        err_list = recent_resp.json()["errorLogs"]
        assert len(err_list) == 1
        assert "***REDACTED***" in err_list[0]["message"]

        models_resp = await ac.get("/api/models")
        assert models_resp.status_code == 200
        models_json = models_resp.json()
        assert models_json["roles"]["fast"] == "gemini-3.8-flash-tiered"
        assert models_json["roles"]["smart"] == "gemini-4-neon-medium"
        assert models_json["roles"]["expert"] == "gemini-4-hydrogen-tiered-high"
        assert all("carbon" not in m.lower() for m in models_json["roles"].values())
        assert "gemini-4-hydrogen-xhigh" in models_json["availableModels"]
