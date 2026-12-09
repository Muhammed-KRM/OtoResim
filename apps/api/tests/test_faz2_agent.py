"""OtoResim Faz 2 testleri: T12 alfa, T13 MCP tool, T14 Orkestrator, T15 Visual QA ve WS."""

import base64
import json
from typing import Any

import httpx
import numpy as np
import pytest
from api.agent.mcp_tools import (
    EDITOR_COMMAND_SPECS,
    build_ghost_patch,
    to_openai_tools,
    validate_tool_call,
)
from api.agent.orchestrator import DesignDirectorOrchestrator
from api.agent.visual_qa import VisualQAService
from api.db.engine import get_db_session
from api.db.log_repository import LogRepository
from api.db.models import AIRequestLog, ChatMessage, FunctionTraceLog, Project
from api.main import create_app
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.routers.agent_router import get_log_repository, get_proxy_client
from api.routers.agent_router import router as agent_router
from api.vision.alpha_refine import apply_alpha_mask_to_rgba, decontaminate_and_refine_alpha
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select


def _build_test_app(
    db_session_factory,
    proxy_client: AntigravityProxyClient,
    monkeypatch,
):
    app = create_app()
    if not any(getattr(route, "path", None) == "/api/agent/chat" for route in app.routes):
        app.include_router(agent_router)

    log_repo = LogRepository(session_factory=db_session_factory)

    async def override_db():
        async with db_session_factory() as session:
            yield session

    app.dependency_overrides[get_db_session] = override_db
    app.dependency_overrides[get_log_repository] = lambda: log_repo
    app.dependency_overrides[get_proxy_client] = lambda: proxy_client
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    return app, log_repo


def test_t12_decontaminate_and_apply_alpha_mask() -> None:
    rgba = np.zeros((24, 24, 4), dtype=np.uint8)
    # 2px yari saydam yesil halo kenar bandi
    rgba[4:20, 4:20] = [0, 255, 0, 128]
    # Ic katman saf kirmizi
    rgba[6:18, 6:18] = [255, 0, 0, 255]

    refined = decontaminate_and_refine_alpha(rgba, edge_radius=2)
    assert refined.shape == (24, 24, 4)
    assert refined.dtype == np.uint8

    # Ic katman ve tam saydam arka plan korunmali
    assert np.all(refined[6:18, 6:18, 3] == 255)
    assert np.all(refined[6:18, 6:18, :3] == np.array([255, 0, 0], dtype=np.uint8))
    assert np.all(refined[:4, :, 3] == 0)
    assert np.all(refined[20:, :, 3] == 0)

    # Kenar halo piksellerindeki yesil sizma en yakin kirmizi on planla degismeli
    halo_px = refined[5, 10]
    assert halo_px[0] > 200
    assert halo_px[1] < 50
    assert 0 < halo_px[3] < 255

    # apply_alpha_mask_to_rgba testi (uint8 ve float maske)
    mask_u8 = np.full((24, 24), 128, dtype=np.uint8)
    masked = apply_alpha_mask_to_rgba(refined, mask_u8)
    assert masked[12, 12, 3] == 128
    assert masked[0, 0, 3] == 0

    with pytest.raises(ValueError):
        decontaminate_and_refine_alpha(np.zeros((10, 10, 3), dtype=np.uint8))
    with pytest.raises(ValueError):
        apply_alpha_mask_to_rgba(rgba, np.zeros((12, 12), dtype=np.uint8))


def test_t13_mcp_tools_schemas_validation_and_ghost_patch() -> None:
    expected_ids = {
        "layer.create",
        "layer.update",
        "layer.delete",
        "layer.reorder",
        "layer.set_style",
        "path.create_bezier",
        "path.bend_segment",
        "path.boolean_op",
        "text.create",
        "text.warp_edge",
        "color.apply_60_30_10",
        "relight.live_apply",
        "canvas.crop_inpaint",
    }
    assert set(EDITOR_COMMAND_SPECS.keys()) == expected_ids

    tools = to_openai_tools()
    assert len(tools) == 13
    for tool in tools:
        assert tool["type"] == "function"
        fn = tool["function"]
        assert fn["name"] in expected_ids
        assert isinstance(fn["description"], str) and fn["description"]
        assert fn["parameters"]["type"] == "object"

    # Gecerli komut dogrulamalari
    assert validate_tool_call("layer.create", {"name": "Hero", "type": "raster"}) == (True, None)
    assert validate_tool_call(
        "color.apply_60_30_10",
        {"primaryHex": "#101820", "secondaryHex": "#334455", "accentHex": "#FF5500"},
    ) == (True, None)
    assert validate_tool_call(
        "path.create_bezier",
        {"name": "Curve", "points": [{"x": 0, "y": 0}, {"x": 100, "y": 50}]},
    ) == (True, None)

    # Gecersiz komut ve parametre reddetme
    assert validate_tool_call("unknown.cmd", {})[0] is False
    assert validate_tool_call("layer.create", {"name": "OnlyName"})[0] is False
    assert validate_tool_call("layer.reorder", {"layerId": "l1", "targetIndex": True})[0] is False
    assert (
        validate_tool_call(
            "color.apply_60_30_10",
            {"primaryHex": "not-a-hex", "secondaryHex": "#334455", "accentHex": "#FF5500"},
        )[0]
        is False
    )
    assert validate_tool_call("layer.delete", {"layerId": "l1", "unexpected": 123})[0] is False

    patch = build_ghost_patch(
        [{"commandId": "text.create", "params": {"text": "BASLIK", "x": 100, "y": 80}}],
        summary="Baslik katmani ekle",
        rationale="Ust bolgede odak olusturur",
    )
    assert patch["status"] == "pending"
    assert patch["patchId"]
    assert patch["commands"][0]["commandId"] == "text.create"
    assert patch["commands"][0]["actor"] == "ai_agent"

    with pytest.raises(ValueError):
        build_ghost_patch(
            [{"commandId": "bad.command", "params": {}}],
            summary="bad",
            rationale="bad",
        )


@pytest.mark.asyncio
async def test_t14_orchestrator_3_gear_routing_fallback_and_chat_endpoint(
    db_session_factory,
    monkeypatch,
) -> None:
    called_models: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        model = body["model"]
        called_models.append(model)

        if model == "gemini-3.5-flash-lite":
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": json.dumps({"intent": "edit", "complexity": "routine"}),
                            }
                        }
                    ]
                },
            )

        user_msg = str(body["messages"][-1]["content"])
        if "plain-text-fallback" in user_msg:
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": (
                                    "Duz metin onerisi (token sk-secretkey999999 gizlenmeli)"
                                ),
                            }
                        }
                    ]
                },
            )

        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": "Baslik katmani hazirlandi.",
                            "tool_calls": [
                                {
                                    "id": "call_1",
                                    "type": "function",
                                    "function": {
                                        "name": "text.create",
                                        "arguments": json.dumps(
                                            {"text": "OTO RESIM", "x": 120, "y": 90}
                                        ),
                                    },
                                }
                            ],
                        }
                    }
                ]
            },
        )

    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    proxy_client = AntigravityProxyClient(
        base_url="http://127.0.0.1:8045/v1",
        api_key="CHANGE_ME",
        transport=httpx.MockTransport(handler),
        log_repo=log_repo,
    )
    orchestrator = DesignDirectorOrchestrator(proxy_client=proxy_client, log_repo=log_repo)

    # 1. Rutin tur (<5 katman) -> light + fast
    res_fast = await orchestrator.run_turn(
        project_id="proj-1",
        message="Baslik ekle",
        scene_json={"layers": [{"id": "l1", "name": "BG", "type": "raster"}]},
    )
    assert res_fast["modelUsed"] == "gemini-3.8-flash-tiered"
    assert res_fast["ghostPatch"] is not None
    assert res_fast["ghostPatch"]["commands"][0]["commandId"] == "text.create"
    assert called_models == ["gemini-3.5-flash-lite", "gemini-3.8-flash-tiered"]

    # 2. >=5 katman -> light + smart
    called_models.clear()
    many_layers = [{"id": f"l{i}", "name": f"L{i}", "type": "raster"} for i in range(5)]
    res_smart = await orchestrator.run_turn(
        project_id="proj-1",
        message="Duzenle",
        scene_json={"layers": many_layers},
    )
    assert res_smart["modelUsed"] == "gemini-4-neon-medium"
    assert called_models == ["gemini-3.5-flash-lite", "gemini-4-neon-medium"]

    # 3. deep_think=True -> light + expert
    called_models.clear()
    res_expert = await orchestrator.run_turn(
        project_id="proj-1",
        message="Derin tasarim analizi",
        scene_json={"layers": []},
        deep_think=True,
    )
    assert res_expert["modelUsed"] == "gemini-4-hydrogen-tiered-high"
    assert called_models == ["gemini-3.5-flash-lite", "gemini-4-hydrogen-tiered-high"]

    # 4. Duz metin geri dususu ve sir maskeleme
    res_plain = await orchestrator.run_turn(
        project_id="proj-1",
        message="plain-text-fallback",
        scene_json={"layers": []},
    )
    assert res_plain["ghostPatch"] is None
    assert "***REDACTED***" in res_plain["reply"]

    # 5. REST /api/agent/chat DB kaydi testi
    async with db_session_factory() as session:
        proj = Project(
            id="proj-db-1",
            name="Test Kapak",
            mode="thumbnail",
            width=1920,
            height=1080,
            scene_json={"id": "proj-db-1", "layers": []},
        )
        session.add(proj)
        await session.commit()

    app, _ = _build_test_app(db_session_factory, proxy_client, monkeypatch)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        chat_resp = await ac.post(
            "/api/agent/chat",
            headers={"X-Correlation-ID": "cid-chat-1"},
            json={"projectId": "proj-db-1", "message": "Baslik koy"},
        )
        assert chat_resp.status_code == 200
        body = chat_resp.json()
        assert body["correlationId"] == "cid-chat-1"
        assert body["modelUsed"] == "gemini-3.8-flash-tiered"
        assert body["ghostPatch"]["commands"][0]["commandId"] == "text.create"

    async with db_session_factory() as session:
        msgs = (
            (
                await session.execute(
                    select(ChatMessage).where(ChatMessage.project_id == "proj-db-1")
                )
            )
            .scalars()
            .all()
        )
        assert len(msgs) == 2
        assert {m.role for m in msgs} == {"user", "assistant"}

        ai_logs = (await session.execute(select(AIRequestLog))).scalars().all()
        assert len(ai_logs) >= 2
        traces = (await session.execute(select(FunctionTraceLog))).scalars().all()
        assert any("run_turn" in t.function_name for t in traces)


@pytest.mark.asyncio
async def test_t15_visual_qa_service_and_endpoint(db_session_factory, monkeypatch) -> None:
    seen_payloads: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        seen_payloads.append(body)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": "Kenar isigi biraz zayif, sicak rim isigi onerildi.",
                            "tool_calls": [
                                {
                                    "id": "qa_call_1",
                                    "type": "function",
                                    "function": {
                                        "name": "relight.live_apply",
                                        "arguments": json.dumps(
                                            {
                                                "targetLayerId": "hero-1",
                                                "azimuthDeg": 45,
                                                "elevationDeg": 30,
                                                "colorHex": "#FFAA33",
                                            }
                                        ),
                                    },
                                }
                            ],
                        }
                    }
                ]
            },
        )

    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    proxy_client = AntigravityProxyClient(
        base_url="http://127.0.0.1:8045/v1",
        api_key="CHANGE_ME",
        transport=httpx.MockTransport(handler),
        log_repo=log_repo,
    )
    qa_service = VisualQAService(proxy_client=proxy_client, log_repo=log_repo)

    b64_img = base64.b64encode(b"\x89PNG\r\n\x1a\nMOCK").decode("ascii")
    direct = await qa_service.analyze_region(
        project_id="proj-qa-1",
        question="Isik uyumu nasil?",
        global_png_b64=b64_img,
        crop_png_b64=b64_img,
        region_layers=[{"id": "hero-1", "name": "Karakter"}],
        deep_think=False,
    )
    assert direct["modelUsed"] == "gemini-4-neon-medium"
    assert direct["suggestedPatch"]["commands"][0]["commandId"] == "relight.live_apply"
    assert len(seen_payloads) == 1
    user_parts = seen_payloads[0]["messages"][-1]["content"]
    assert sum(1 for p in user_parts if p["type"] == "image_url") == 2

    app, _ = _build_test_app(db_session_factory, proxy_client, monkeypatch)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        qa_resp = await ac.post(
            "/api/agent/qa",
            headers={"X-Correlation-ID": "cid-qa-1"},
            json={
                "projectId": "proj-qa-1",
                "question": "Detay netligi yeterli mi?",
                "globalPngB64": b64_img,
                "cropPngB64": b64_img,
                "regionLayersJson": [{"id": "hero-1"}],
                "deepThink": True,
            },
        )
        assert qa_resp.status_code == 200
        qa_body = qa_resp.json()
        assert qa_body["correlationId"] == "cid-qa-1"
        assert qa_body["modelUsed"] == "gemini-4-hydrogen-tiered-high"
        assert qa_body["suggestedPatch"]["commands"][0]["commandId"] == "relight.live_apply"


def test_ws_session_chat_snapshot_verification_and_ping(
    db_session_factory,
    monkeypatch,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        model = body["model"]
        user_content = body["messages"][-1]["content"]

        if model == "gemini-3.5-flash-lite":
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": json.dumps({"intent": "edit", "complexity": "routine"}),
                            }
                        }
                    ]
                },
            )

        if isinstance(user_content, list):
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": json.dumps({"ok": True, "notes": "Hizalama temiz."}),
                            }
                        }
                    ]
                },
            )

        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": "Katman eklendi.",
                            "tool_calls": [
                                {
                                    "id": "ws_call_1",
                                    "type": "function",
                                    "function": {
                                        "name": "layer.create",
                                        "arguments": json.dumps({"name": "Kupa", "type": "raster"}),
                                    },
                                }
                            ],
                        }
                    }
                ]
            },
        )

    log_repo = LogRepository(session_factory=db_session_factory)
    proxy_client = AntigravityProxyClient(
        base_url="http://127.0.0.1:8045/v1",
        api_key="CHANGE_ME",
        transport=httpx.MockTransport(handler),
        log_repo=log_repo,
    )
    app, _ = _build_test_app(db_session_factory, proxy_client, monkeypatch)
    sample_b64 = base64.b64encode(b"\x89PNG\r\n\x1a\nSNAP").decode("ascii")

    with TestClient(app) as client:
        with client.websocket_connect("/ws/session/proj-ws-1") as ws:
            ws.send_json({"type": "ping"})
            pong = ws.receive_json()
            assert pong["type"] == "pong"
            assert pong["projectId"] == "proj-ws-1"

            ws.send_json(
                {
                    "type": "chat",
                    "message": "Altin kupa ekle",
                    "sceneJson": {"layers": []},
                }
            )

            msg1 = ws.receive_json()
            assert msg1["type"] == "step_progress"
            assert msg1["step"] == "intent_check"

            msg2 = ws.receive_json()
            assert msg2["type"] == "step_progress"
            assert msg2["step"] == "orchestrating"

            msg3 = ws.receive_json()
            assert msg3["type"] == "ghost_patch"
            assert msg3["patch"]["commands"][0]["commandId"] == "layer.create"

            msg4 = ws.receive_json()
            assert msg4["type"] == "request_snapshot"

            ws.send_json({"type": "snapshot_response", "snapshotBase64": sample_b64})

            msg5 = ws.receive_json()
            assert msg5["type"] == "verification_result"
            assert msg5["ok"] is True
            assert msg5["notes"] == "Hizalama temiz."

            msg6 = ws.receive_json()
            assert msg6["type"] == "chat_result"
            assert msg6["executedVerification"] is True


def test_build_ghost_patch_moves_background_to_bottom():
    patch = build_ghost_patch(
        [
            {
                "commandId": "text.create",
                "params": {"text": "MASABASI", "x": 400, "y": 400, "fontSize": 64},
            },
            {
                "commandId": "layer.create",
                "params": {
                    "name": "Arka Plan",
                    "type": "shape",
                    "semanticRole": "background",
                    "data": {"width": 1920, "height": 1080, "fill": "#E8B204"},
                },
            },
        ],
        summary="Logo taslagi",
        rationale="Z-order testi",
        canvas_width=1920,
        canvas_height=1080,
    )
    assert patch["commands"][0]["commandId"] == "layer.create"
    assert patch["commands"][1]["commandId"] == "text.create"


@pytest.mark.asyncio
async def test_orchestrator_advice_discovery_skips_tools_and_returns_options():
    captured_tools_args: list[Any] = []

    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode("utf-8"))
        model = payload.get("model", "")
        if "lite" in model:
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": '{"intent": "advice_discover", "complexity": "routine"}',
                            }
                        }
                    ]
                },
            )
        captured_tools_args.append(payload.get("tools"))
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": (
                                "1) Koyu zemin uzerine altin sarisi minimalist logo "
                                "deneyebilirsiniz.\n2) Zar veya kalkan simgesi ister misiniz?"
                            ),
                        }
                    }
                ]
            },
        )

    proxy = AntigravityProxyClient(transport=httpx.MockTransport(handler))
    orchestrator = DesignDirectorOrchestrator(proxy_client=proxy, log_repo=None)
    result = await orchestrator.run_turn(
        project_id="proj-discover",
        message="Minimal bir logo icin nasil bir tasarim yapabilirim?",
        scene_json={"layers": []},
    )
    assert result["ghostPatch"] is None
    assert len(result["clarificationOptions"]) >= 2
    assert captured_tools_args == [None]


@pytest.mark.asyncio
async def test_orchestrator_logo_draw_uses_image_generation_and_rare_font():
    import base64

    png_b64 = base64.b64encode(b"\x89PNG\r\n\x1a\nFAKE_PNG").decode("ascii")

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if ":generateContent" in url:
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"inlineData": {"mimeType": "image/png", "data": png_b64}}
                                ]
                            }
                        }
                    ]
                },
            )
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": '{"intent": "edit", "complexity": "routine"}',
                        }
                    }
                ]
            },
        )

    proxy = AntigravityProxyClient(transport=httpx.MockTransport(handler))
    orchestrator = DesignDirectorOrchestrator(proxy_client=proxy, log_repo=None)
    result = await orchestrator.run_turn(
        project_id="proj-logo-img",
        message="Bu tarifi şimdi tuvale çiz",
        history=[
            {
                "role": "user",
                "content": "bu Masabaşı adında kutu oyunu kulübü #E8B204 bukalemun maskot logo",
            }
        ],
        scene_json={"mode": "logo", "width": 1920, "height": 1080, "layers": []},
    )
    patch = result["ghostPatch"]
    assert patch is not None
    assert patch["commands"][0]["params"]["semanticRole"] == "background"
    assert patch["commands"][1]["params"]["type"] == "raster"
    assert patch["commands"][1]["params"]["data"]["imageB64"] == png_b64
    assert patch["commands"][2]["commandId"] == "text.create"
    assert patch["commands"][2]["params"]["color"] == "#E8B204"
    assert patch["commands"][2]["params"]["fontFamily"] == "Cinzel Decorative"


def test_split_generated_image_into_multiple_selectable_layers():
    import cv2
    import numpy as np
    from api.agent.orchestrator import _split_generated_image_into_layers

    img = np.full((200, 200, 3), (35, 23, 16), dtype=np.uint8)
    cv2.rectangle(img, (40, 20), (160, 50), (4, 178, 232), thickness=-1)
    cv2.circle(img, (100, 125), 40, (4, 178, 232), thickness=-1)
    ok, buf = cv2.imencode(".png", cv2.cvtColor(img, cv2.COLOR_RGB2BGR))
    assert ok

    layers = _split_generated_image_into_layers(
        buf.tobytes(),
        target_x=510,
        target_y=90,
        target_size=900,
        brand_title="Masabaşı",
    )
    assert len(layers) == 2
    assert all(cmd["commandId"] == "layer.create" for cmd in layers)
    assert layers[0]["params"]["y"] < layers[1]["params"]["y"]
