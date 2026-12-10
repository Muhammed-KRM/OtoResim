"""OtoResim R2-R6 backend iyilestirme testleri (Gap 11, 12, 13, 18)."""

from __future__ import annotations

import base64
import io
import json
from typing import Any

import cv2
import httpx
import numpy as np
import pytest
from api.agent.orchestrator import DesignDirectorOrchestrator
from api.db.log_repository import LogRepository
from api.main import create_app
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.routers.character_router import get_log_repository as get_char_log_repo
from api.routers.character_router import get_proxy_client as get_char_proxy
from api.routers.vision_router import get_log_repository as get_vision_log_repo
from api.routers.vision_router import get_proxy_client as get_vision_proxy
from httpx import ASGITransport, AsyncClient
from PIL import Image


def _encode_png_b64(arr: np.ndarray) -> str:
    mode = "RGBA" if arr.shape[2] == 4 else "RGB"
    buf = io.BytesIO()
    Image.fromarray(arr, mode=mode).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _decode_b64_rgba(b64_str: str) -> np.ndarray:
    raw = base64.b64decode(b64_str)
    with Image.open(io.BytesIO(raw)) as img:
        return np.asarray(img.convert("RGBA"), dtype=np.uint8)


def _make_subject_on_solid_backdrop(
    size: int = 128,
    bg_rgb: tuple[int, int, int] = (15, 23, 42),
    fg_rgb: tuple[int, int, int] = (232, 178, 4),
) -> str:
    img = np.full((size, size, 3), bg_rgb, dtype=np.uint8)
    cv2.circle(img, (size // 2, size // 2), size // 4, fg_rgb, thickness=-1)
    return _encode_png_b64(img)


def _build_test_app(
    db_session_factory: Any,
    proxy_client: AntigravityProxyClient,
    monkeypatch: pytest.MonkeyPatch,
):
    app = create_app()
    log_repo = LogRepository(session_factory=db_session_factory)
    app.dependency_overrides[get_vision_log_repo] = lambda: log_repo
    app.dependency_overrides[get_vision_proxy] = lambda: proxy_client
    app.dependency_overrides[get_char_log_repo] = lambda: log_repo
    app.dependency_overrides[get_char_proxy] = lambda: proxy_client
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    return app, log_repo


@pytest.mark.asyncio
async def test_r2_orchestrator_clear_canvas_deletes_all_layers(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    proxy = AntigravityProxyClient(
        transport=httpx.MockTransport(lambda _req: httpx.Response(500)),
        log_repo=log_repo,
    )
    orchestrator = DesignDirectorOrchestrator(proxy_client=proxy, log_repo=log_repo)

    scene = {
        "id": "proj-clear",
        "width": 1280,
        "height": 720,
        "layers": [
            {"id": "bg-1", "name": "Arka Plan", "type": "shape"},
            {"id": "subj-1", "name": "Maskot", "type": "raster"},
            {"id": "txt-1", "name": "Baslik", "type": "text"},
        ],
    }

    for prompt in ("tuvali temizle", "her seyi sil", "sahneyi sifirla"):
        res = await orchestrator.run_turn(
            project_id="proj-clear",
            message=prompt,
            scene_json=scene,
        )
        patch = res["ghostPatch"]
        assert patch is not None
        assert [c["commandId"] for c in patch["commands"]] == [
            "layer.delete",
            "layer.delete",
            "layer.delete",
        ]
        assert [c["params"]["layerId"] for c in patch["commands"]] == [
            "bg-1",
            "subj-1",
            "txt-1",
        ]

    empty_res = await orchestrator.run_turn(
        project_id="proj-clear",
        message="tuvali temizle",
        scene_json={"id": "proj-clear", "layers": []},
    )
    assert empty_res["ghostPatch"] is None


@pytest.mark.asyncio
async def test_r2_hybrid_orchestrator_isolated_subject_and_native_layers(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured_image_prompts: list[str] = []
    subject_b64 = _make_subject_on_solid_backdrop(128, (15, 23, 42), (46, 204, 113))

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        body = json.loads(request.content.decode("utf-8"))
        if ":generateContent" in url:
            parts = body["contents"][0]["parts"]
            captured_image_prompts.append(str(parts[-1]["text"]))
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"inlineData": {"mimeType": "image/png", "data": subject_b64}}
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

    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    proxy = AntigravityProxyClient(
        transport=httpx.MockTransport(handler),
        log_repo=log_repo,
    )
    orchestrator = DesignDirectorOrchestrator(proxy_client=proxy, log_repo=log_repo)

    res = await orchestrator.run_turn(
        project_id="proj-hybrid-1",
        message="Bu tarifi şimdi tuvale çiz",
        history=[
            {
                "role": "user",
                "content": "bu Masabaşı adında kutu oyunu kulübü #E8B204 bukalemun maskot logo",
            }
        ],
        scene_json={"mode": "logo", "width": 1920, "height": 1080, "layers": []},
    )

    assert len(captured_image_prompts) == 1
    assert "STRICTLY NO TEXT, NO LETTERS" in captured_image_prompts[0]
    assert "NO OUTER BORDER FRAME" in captured_image_prompts[0]

    patch = res["ghostPatch"]
    assert patch is not None
    cmds = patch["commands"]

    # Istenmeyen dis cerceve ve yazi bukumu otomatik eklenmemeli
    assert cmds[0]["commandId"] == "layer.create"
    assert cmds[0]["params"]["semanticRole"] == "background"
    assert cmds[0]["params"]["type"] == "shape"

    assert cmds[1]["commandId"] == "layer.create"
    assert cmds[1]["params"]["semanticRole"] == "subject"
    assert cmds[1]["params"]["type"] == "raster"
    decoded_subj = _decode_b64_rgba(cmds[1]["params"]["data"]["imageB64"])
    assert int(decoded_subj[0, 0, 3]) == 0
    assert int(decoded_subj[decoded_subj.shape[0] // 2, decoded_subj.shape[1] // 2, 3]) == 255

    assert cmds[2]["commandId"] == "text.create"
    assert cmds[2]["params"]["color"] == "#E8B204"
    assert cmds[2]["params"]["colorHex"] == "#E8B204"
    assert cmds[2]["params"]["align"] == "center"
    assert cmds[2]["params"]["fontFamily"] == "Cinzel Decorative"
    assert len(cmds) == 3

    # Acikca altigen dis cerceve ve yay bukum istendiginde ise uyumlu tonda eklenmeli
    res_with_frame = await orchestrator.run_turn(
        project_id="proj-hybrid-frame",
        message="Altıgen dış çerçeve içinde kavisli yay yazılı logo çiz",
        history=[
            {
                "role": "user",
                "content": "bu Masabaşı adında kutu oyunu kulübü #E8B204 bukalemun maskot logo",
            }
        ],
        scene_json={"mode": "logo", "width": 1920, "height": 1080, "layers": []},
    )
    f_cmds = res_with_frame["ghostPatch"]["commands"]
    assert f_cmds[1]["params"]["semanticRole"] == "outer_frame"
    assert f_cmds[1]["params"]["data"]["shapeKind"] == "hexagon"
    assert f_cmds[1]["params"]["data"]["fillHex"] != "#1E293B"
    assert f_cmds[4]["commandId"] == "text.warp_edge"


@pytest.mark.asyncio
async def test_r3_sketch_to_layers_generative_ai_and_fallback(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen_prompts: list[str] = []
    plant_b64 = _make_subject_on_solid_backdrop(96, (15, 23, 42), (34, 197, 94))
    rock_b64 = _make_subject_on_solid_backdrop(96, (15, 23, 42), (148, 163, 184))

    def ok_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        prompt_text = str(body["contents"][0]["parts"][-1]["text"])
        seen_prompts.append(prompt_text)
        chosen = plant_b64 if "Bitkiler" in prompt_text else rock_b64
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [{"inlineData": {"mimeType": "image/png", "data": chosen}}]
                        }
                    }
                ]
            },
        )

    proxy_ok = AntigravityProxyClient(transport=httpx.MockTransport(ok_handler))
    app, _ = _build_test_app(db_session_factory, proxy_ok, monkeypatch)

    sketch = np.zeros((160, 160, 4), dtype=np.uint8)
    cv2.rectangle(sketch, (16, 20), (64, 70), (255, 0, 0, 255), thickness=-1)
    cv2.rectangle(sketch, (90, 80), (140, 130), (0, 200, 83, 255), thickness=-1)
    cv2.arrowedLine(sketch, (20, 130), (80, 145), (0, 102, 255, 255), thickness=4, tipLength=0.25)
    bg_rgb = np.full((160, 160, 3), [240, 185, 115], dtype=np.uint8)

    legend = [
        {"colorHex": "#FF0000", "label": "Bitkiler", "semanticRole": "object"},
        {"colorHex": "#00C853", "label": "Taslar", "semanticRole": "object"},
        {"colorHex": "#0066FF", "label": "isik", "semanticRole": "light_direction"},
    ]

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp_ai = await client.post(
            "/api/vision/sketch-to-layers",
            json={
                "projectId": "proj-sketch-ai",
                "sketchPngB64": _encode_png_b64(sketch),
                "backgroundPngB64": _encode_png_b64(bg_rgb),
                "legend": legend,
                "useAi": True,
            },
        )
        assert resp_ai.status_code == 200
        data_ai = resp_ai.json()
        assert len(seen_prompts) == 2
        assert len(data_ai["layers"]) == 2
        for lyr in data_ai["layers"]:
            assert lyr["modelUsed"] == "gemini-nano-banana-3"
            bx, by, bw, bh = lyr["bbox"]
            decoded = _decode_b64_rgba(lyr["rgbaB64"])
            assert decoded.shape == (bh, bw, 4)
            assert int(decoded[0, 0, 3]) == 0
            assert int(decoded[bh // 2, bw // 2, 3]) > 200

        # useAi=False -> deterministik maske geri dususu
        seen_prompts.clear()
        resp_det = await client.post(
            "/api/vision/sketch-to-layers",
            json={
                "projectId": "proj-sketch-det",
                "sketchPngB64": _encode_png_b64(sketch),
                "legend": legend,
                "useAi": False,
            },
        )
        assert resp_det.status_code == 200
        assert len(seen_prompts) == 0
        assert all(lyr["modelUsed"] == "deterministic-mask" for lyr in resp_det.json()["layers"])


@pytest.mark.asyncio
async def test_r3_region_inpaint_1_6x_feathered_ai_and_fallback(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ai_crop = np.full((64, 64, 4), [90, 195, 250, 255], dtype=np.uint8)
    ai_crop_b64 = _encode_png_b64(ai_crop)

    def ok_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"inlineData": {"mimeType": "image/png", "data": ai_crop_b64}}
                            ]
                        }
                    }
                ]
            },
        )

    proxy_ok = AntigravityProxyClient(transport=httpx.MockTransport(ok_handler))
    app, _ = _build_test_app(db_session_factory, proxy_ok, monkeypatch)

    canvas = np.full((256, 256, 4), [30, 40, 60, 255], dtype=np.uint8)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.post(
            "/api/vision/region-inpaint",
            json={
                "projectId": "proj-inpaint",
                "canvasPngB64": _encode_png_b64(canvas),
                "regionBox": [96, 96, 40, 40],
                "prompt": "Parlayan kristal ekle",
                "featherPx": 12,
                "useAi": True,
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["cropBox"] == [84, 84, 64, 64]
        assert body["modelUsed"] == "gemini-nano-banana-3"
        assert body["correlationId"]

        patched = _decode_b64_rgba(body["patchedCropPngB64"])
        assert patched.shape == (64, 64, 4)
        # Gauss feather sinir kontrolu: en dis kenar 0, ic cekirdek 255, ara bant yumusak
        assert int(patched[0, 32, 3]) == 0
        assert int(patched[63, 32, 3]) == 0
        assert int(patched[32, 0, 3]) == 0
        assert 0 < int(patched[6, 32, 3]) < 255
        assert int(patched[32, 32, 3]) == 255

        # useAi=False fallback
        resp_det = await client.post(
            "/api/vision/region-inpaint",
            json={
                "projectId": "proj-inpaint",
                "canvasPngB64": _encode_png_b64(canvas),
                "regionBox": [96, 96, 40, 40],
                "prompt": "Temizle",
                "featherPx": 12,
                "useAi": False,
            },
        )
        assert resp_det.status_code == 200
        assert resp_det.json()["modelUsed"] == "deterministic-region-inpaint"

        # Gecersiz regionBox -> 400
        bad_resp = await client.post(
            "/api/vision/region-inpaint",
            json={
                "projectId": "proj-inpaint",
                "canvasPngB64": _encode_png_b64(canvas),
                "regionBox": [10, 10, 0, 20],
                "prompt": "Test",
            },
        )
        assert bad_resp.status_code == 400
        assert bad_resp.json()["error"] == "VALIDATION_ERROR"


@pytest.mark.asyncio
async def test_r6_pose_to_character_and_prop_endpoint(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    char_b64 = _make_subject_on_solid_backdrop(160, (15, 23, 42), (96, 165, 250))
    prop_b64 = _make_subject_on_solid_backdrop(160, (15, 23, 42), (245, 158, 11))
    seen_prompts: list[str] = []

    def ok_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        prompt_text = str(body["contents"][0]["parts"][-1]["text"])
        seen_prompts.append(prompt_text)
        chosen = prop_b64 if "prop/accessory" in prompt_text else char_b64
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [{"inlineData": {"mimeType": "image/png", "data": chosen}}]
                        }
                    }
                ]
            },
        )

    proxy_ok = AntigravityProxyClient(transport=httpx.MockTransport(ok_handler))
    app, _ = _build_test_app(db_session_factory, proxy_ok, monkeypatch)

    sketch = np.zeros((160, 160, 4), dtype=np.uint8)
    cv2.line(sketch, (20, 30), (80, 60), (255, 0, 0, 255), thickness=5)
    cv2.line(sketch, (130, 30), (100, 90), (0, 200, 83, 255), thickness=5)
    cv2.arrowedLine(sketch, (70, 120), (120, 70), (0, 102, 255, 255), thickness=4, tipLength=0.25)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.post(
            "/api/vision/pose-to-character",
            json={
                "projectId": "proj-char-r6",
                "sketchPngB64": _encode_png_b64(sketch),
                "characterPrompt": "Siber sovalyenin tam vucut cizimi",
                "propPrompt": "Mavi enerji kilici",
                "useAi": True,
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert len(seen_prompts) == 2
        assert body["modelUsed"] == "gemini-nano-banana-3"
        assert "right_arm" in body["poseDescription"]
        assert body["rightArmAngleDeg"] is not None
        assert body["leftArmAngleDeg"] is not None
        assert body["propAngleDeg"] is not None
        assert body["correlationId"]

        char_rgba = _decode_b64_rgba(body["characterPngB64"])
        prop_rgba = _decode_b64_rgba(body["propPngB64"])
        assert char_rgba.shape == (160, 160, 4)
        assert prop_rgba.shape == (160, 160, 4)
        assert int(char_rgba[0, 0, 3]) == 0
        assert int(char_rgba[80, 80, 3]) == 255
        assert int(prop_rgba[0, 0, 3]) == 0
        assert int(prop_rgba[80, 80, 3]) == 255

        # propPrompt yokken propPngB64 None donmeli
        seen_prompts.clear()
        resp_no_prop = await client.post(
            "/api/vision/pose-to-character",
            json={
                "projectId": "proj-char-r6",
                "sketchPngB64": _encode_png_b64(sketch),
                "characterPrompt": "Zirhli muhafiz",
                "useAi": False,
            },
        )
        assert resp_no_prop.status_code == 200
        no_prop_body = resp_no_prop.json()
        assert len(seen_prompts) == 0
        assert no_prop_body["propPngB64"] is None
        assert no_prop_body["modelUsed"] == "deterministic-pose-character"
        det_char = _decode_b64_rgba(no_prop_body["characterPngB64"])
        assert det_char.shape == (160, 160, 4)
        assert int(det_char[:, :, 3].max()) == 255


@pytest.mark.asyncio
async def test_director_strips_recipe_meta_preserves_long_user_history_and_avoids_otoresim(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured_prompts: list[str] = []
    icon_b64 = _make_subject_on_solid_backdrop(120, (15, 23, 42), (232, 178, 4))

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if ":generateContent" in url:
            body = json.loads(request.content.decode("utf-8"))
            captured_prompts.append(str(body["contents"][0]["parts"][0]["text"]))
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"inlineData": {"mimeType": "image/png", "data": icon_b64}}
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

    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    proxy = AntigravityProxyClient(transport=httpx.MockTransport(handler), log_repo=log_repo)
    orchestrator = DesignDirectorOrchestrator(proxy_client=proxy, log_repo=log_repo)

    long_history: list[dict[str, str]] = [
        {
            "role": "user",
            "content": (
                "Ben bir logo yapmak istiyorum bu Masabaşı Kulübü adında "
                "kutu oyunu kulübü logosu bukalemun maskot ve M harfi HEX: #E8B204"
            ),
        },
        {"role": "assistant", "content": "Öneri seçenekleri hazırlandı."},
    ]
    for _ in range(6):
        long_history.append({"role": "user", "content": "Bu tarifi şimdi tuvale çiz"})
        long_history.append({"role": "assistant", "content": "Önizleme hazırlandı."})

    res = await orchestrator.run_turn(
        project_id="proj-long-hist",
        message="Bu tarifi şimdi tuvale çiz",
        history=long_history,
        scene_json={"mode": "logo", "width": 1920, "height": 1080, "layers": []},
    )
    assert len(captured_prompts) == 1
    prompt_used = captured_prompts[0]
    assert "bukalemun" in prompt_used.lower()
    assert "chameleon mascot" in prompt_used.lower()
    assert "food, soup, cooking recipes" in prompt_used.lower()
    assert "bu tarifi şimdi tuvale çiz" not in prompt_used.lower()

    patch = res["ghostPatch"]
    assert patch is not None
    text_cmds = [c for c in patch["commands"] if c["commandId"] == "text.create"]
    assert len(text_cmds) == 1
    assert text_cmds[0]["params"]["text"] == "MASABAŞI KULÜBÜ"

    # Marka adi hic verilmediginde rastgele "OTO RESIM" yazisi basmamali
    captured_prompts.clear()
    res_no_brand = await orchestrator.run_turn(
        project_id="proj-no-brand",
        message="Minimalist altın bukalemun logosu çiz",
        history=[],
        scene_json={"mode": "logo", "width": 1920, "height": 1080, "layers": []},
    )
    patch_nb = res_no_brand["ghostPatch"]
    assert patch_nb is not None
    assert not any(
        c["commandId"] == "text.create" and "OTO RESIM" in str(c["params"].get("text", "")).upper()
        for c in patch_nb["commands"]
    )


def test_ws_session_forwards_history_to_orchestrator(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from fastapi.testclient import TestClient

    captured_histories: list[Any] = []
    empty_proxy = AntigravityProxyClient(
        transport=httpx.MockTransport(lambda _r: httpx.Response(200, json={}))
    )
    app, _ = _build_test_app(
        db_session_factory,
        empty_proxy,
        monkeypatch,
    )

    class SpyOrchestrator:
        async def run_turn(self, **kwargs: Any) -> dict[str, Any]:
            captured_histories.append(kwargs.get("history"))
            return {
                "reply": "Tamam",
                "ghostPatch": None,
                "clarificationOptions": [],
                "executedVerification": False,
                "modelUsed": "spy",
                "correlationId": "cid-ws-hist",
            }

    from api.routers.agent_router import get_orchestrator

    app.dependency_overrides[get_orchestrator] = lambda: SpyOrchestrator()
    client = TestClient(app)
    with client.websocket_connect("/ws/session/proj-ws-hist") as ws:
        ws.send_json(
            {
                "type": "chat",
                "message": "Bu tarifi şimdi tuvale çiz",
                "history": [{"role": "user", "content": "Masabaşı Kulübü bukalemun logosu"}],
                "sceneJson": {"mode": "logo", "width": 1920, "height": 1080, "layers": []},
            }
        )
        msg = ws.receive_json()
        assert msg["type"] == "chat_result"
    assert len(captured_histories) == 1
    assert captured_histories[0] == [
        {"role": "user", "content": "Masabaşı Kulübü bukalemun logosu"}
    ]


@pytest.mark.asyncio
async def test_exact_masabasi_minimal_chameleon_hex_tail_no_extras(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured_prompts: list[str] = []
    icon_b64 = _make_subject_on_solid_backdrop(120, (35, 23, 16), (232, 178, 4))

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if ":generateContent" in url:
            body = json.loads(request.content.decode("utf-8"))
            captured_prompts.append(str(body["contents"][0]["parts"][0]["text"]))
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"inlineData": {"mimeType": "image/png", "data": icon_b64}}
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

    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    proxy = AntigravityProxyClient(transport=httpx.MockTransport(handler), log_repo=log_repo)
    orchestrator = DesignDirectorOrchestrator(proxy_client=proxy, log_repo=log_repo)

    msg1 = (
        "Ben bir logo yapmak istiyorum bu Masabaşı kuluübü adında bir kutu oyunu kulübünün "
        "logosu olucak.\nana rengimiz altın sarısı yada hardal sarısı gibi bişey\n"
        "Ana Ton (Ortalama):\nHEX: #E8B204\nRGB: 232, 178, 4\nCMYK: 0%, 23%, 98%, 9%\n"
        "HSL: 46°, 97%, 46%\nIşık Alan Parlak Kısımlar: #F2C108 (Canlı Altın Sarısı)\n"
        "Gölgeli / Dokulu Kısımlar: #D19800 (Koyu Hardal / Kehribar Sarısı)\n"
        "minimal ve basit bir görünüm istiyorum nasıl bir logo yapabilirim"
    )
    msg2 = (
        "2. Minimal Bukalemun Maskotu iyi bir fikir öyle yapmalı. belki masada bir bukalemun "
        "olabilir. ve melki bir şekilde masa yada bukalemunda M hafine benzer bişey yapabiliriz"
    )
    msg3 = (
        "Logoyu **koyu kahverengi** zemin üzerine altın sarısı ağırlıklı yapalım\n\n"
        "kuyruğuda altıgen olsun."
    )

    res = await orchestrator.run_turn(
        project_id="proj-masabasi-exact",
        message=msg3,
        history=[
            {"role": "user", "content": msg1},
            {"role": "assistant", "content": "2. Minimal Bukalemun Maskotu önerebilirim."},
            {"role": "user", "content": msg2},
            {"role": "assistant", "content": "Detayları netleştirelim."},
        ],
        scene_json={
            "mode": "logo",
            "width": 1920,
            "height": 1080,
            "layers": [],
            "brandName": "Masabaşı kuluübü",
        },
    )

    assert len(captured_prompts) == 1
    p = captured_prompts[0]
    assert "kuyruğuda altıgen" in p.lower()
    assert "M" in p
    assert "strictly no letters" not in p.lower()
    assert "#e5e7eb" in p.lower()
    assert "#0f172a" not in p.lower()
    assert "food, soup, cooking recipes" in p.lower()
    assert "no outer border frame" in p.lower()

    cmds = res["ghostPatch"]["commands"]
    roles = [c["params"].get("semanticRole") for c in cmds]
    assert "outer_frame" not in roles
    assert not any(c["commandId"] == "text.warp_edge" for c in cmds)

    assert cmds[0]["params"]["data"]["fillHex"] == "#231710"
    text_cmd = next(c for c in cmds if c["commandId"] == "text.create")
    assert text_cmd["params"]["text"] == "MASABAŞI KULÜBÜ"
    assert text_cmd["params"]["color"] == "#E8B204"
    assert text_cmd["params"]["colorHex"] == "#E8B204"
    assert text_cmd["params"]["align"] == "center"


@pytest.mark.asyncio
async def test_clarification_answer_without_draw_verb_triggers_hybrid_image_gen(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured_prompts: list[str] = []
    icon_b64 = _make_subject_on_solid_backdrop(120, (35, 23, 16), (232, 178, 4))

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if ":generateContent" in url:
            body = json.loads(request.content.decode("utf-8"))
            captured_prompts.append(str(body["contents"][0]["parts"][0]["text"]))
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"inlineData": {"mimeType": "image/png", "data": icon_b64}}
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

    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    proxy = AntigravityProxyClient(transport=httpx.MockTransport(handler), log_repo=log_repo)
    orchestrator = DesignDirectorOrchestrator(proxy_client=proxy, log_repo=log_repo)

    msg1 = (
        "Ben bir logo yapmak istiyorum bu Masabaşı kuluübü adında bir kutu oyunu kulübünün "
        "logosu olucak HEX: #E8B204 minimal ve basit bir görünüm istiyorum "
        "nasıl bir logo yapabilirim"
    )
    msg2 = (
        "Yazı Stili Tercihi Cinzel Decorative ailesinin Bold u olablir\n\n"
        "daha sıcak renkler olsun\n\n"
        "Ekstra Kutu Oyunu İpucu hiçbir yerde ekstra birşey olmasın basa başında oturan bir "
        "bukalemun ve masain m harfini andıran bir örtüsü olucak bunlar geometrik şekillerden "
        "olucak ve bukalemeun kuyruğu belli belirsiz bir altıgen şeklinde olucak"
    )

    res = await orchestrator.run_turn(
        project_id="proj-clarify-answer",
        message=msg2,
        history=[
            {"role": "user", "content": msg1},
            {"role": "assistant", "content": "Yazı stili ve sembol tercihiniz nedir?"},
        ],
        scene_json={
            "mode": "logo",
            "width": 1920,
            "height": 1080,
            "layers": [],
            "brandName": "Masabaşı kuluübü",
        },
    )

    assert len(captured_prompts) == 1
    p = captured_prompts[0]
    assert "M" in p
    assert "strictly no letters" not in p.lower()
    assert "board game table" not in p.lower()
    assert "dice, pawns, meeples" in p.lower()
    assert "#e5e7eb" in p.lower()

    cmds = res["ghostPatch"]["commands"]
    assert cmds[0]["params"]["data"]["fillHex"] == "#231710"
    text_cmd = next(c for c in cmds if c["commandId"] == "text.create")
    assert text_cmd["params"]["text"] == "MASABAŞI KULÜBÜ"
    assert text_cmd["params"]["colorHex"] == "#E8B204"
    assert text_cmd["params"]["align"] == "center"


def test_split_graphic_into_sublayers_preserves_exact_pixels() -> None:
    from api.vision.layer_decomposer import split_graphic_into_sublayers

    rgba = np.zeros((120, 120, 4), dtype=np.uint8)
    # Ust figur: parlak altin sarisi (#E8B204 -> RGB 232, 178, 4)
    rgba[10:45, 25:95] = (232, 178, 4, 255)
    # Alt kaide: kehribar/altin (#D19800 -> RGB 209, 152, 0)
    rgba[60:110, 20:100] = (209, 152, 0, 255)
    # Her iki bolgede koyu kahverengi detaylar (#3A2210 -> RGB 58, 34, 16)
    rgba[15:25, 35:50] = (58, 34, 16, 255)
    rgba[70:95, 45:75] = (58, 34, 16, 255)

    parts = split_graphic_into_sublayers(rgba, base_name="Masabaşı")
    assert len(parts) == 3

    reconstructed = np.zeros_like(rgba)
    for part in parts:
        pmask = part["mask"]
        reconstructed[pmask] = rgba[pmask]
    assert np.array_equal(reconstructed, rgba)


@pytest.mark.asyncio
async def test_surgical_revision_passes_existing_subject_as_input_image_and_preserves_layers(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen_inputs: list[Any] = []
    seen_prompts: list[str] = []

    def make_multitone_logo_bytes() -> bytes:
        img = np.full((128, 128, 4), (229, 231, 235, 255), dtype=np.uint8)
        img[16:50, 30:98] = (232, 178, 4, 255)
        img[68:112, 24:104] = (209, 152, 0, 255)
        img[24:36, 40:60] = (74, 44, 17, 255)
        ok, buf = cv2.imencode(".png", cv2.cvtColor(img, cv2.COLOR_RGBA2BGRA))
        assert ok
        return buf.tobytes()

    logo_png = make_multitone_logo_bytes()
    logo_b64 = base64.b64encode(logo_png).decode("ascii")

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if ":generateContent" in url:
            body = json.loads(request.content.decode("utf-8"))
            req_parts = body["contents"][0]["parts"]
            seen_inputs.append([p for p in req_parts if "inlineData" in p])
            text_part = next(p["text"] for p in req_parts if "text" in p)
            seen_prompts.append(str(text_part))
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"inlineData": {"mimeType": "image/png", "data": logo_b64}}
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

    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    proxy = AntigravityProxyClient(transport=httpx.MockTransport(handler), log_repo=log_repo)
    orchestrator = DesignDirectorOrchestrator(proxy_client=proxy, log_repo=log_repo)

    res = await orchestrator.run_turn(
        project_id="proj-surgical-rev",
        message=(
            "hiç bir şeyi değişmeden kahverengi detaylar logoya uygulansın "
            "arkaplandan ayrı olsun"
        ),
        history=[{"role": "user", "content": "Masabaşı Kulübü bukalemun logosu çiz"}],
        scene_json={
            "mode": "logo",
            "width": 1920,
            "height": 1080,
            "layers": [
                {
                    "id": "bg-1",
                    "name": "Zemin Arka Plan",
                    "type": "shape",
                    "semanticRole": "background",
                    "visible": True,
                    "data": {"width": 1920, "height": 1080, "fillHex": "#231710"},
                },
                {
                    "id": "subj-old",
                    "name": "Masabaşı Özne",
                    "type": "raster",
                    "semanticRole": "subject",
                    "visible": True,
                    "transform": {"x": 580, "y": 160},
                    "data": {"width": 760, "height": 760, "imageB64": logo_b64},
                },
                {
                    "id": "txt-1",
                    "name": "MASABAŞI KULÜBÜ",
                    "type": "text",
                    "visible": True,
                    "data": {"text": "MASABAŞI KULÜBÜ"},
                },
            ],
        },
    )

    assert len(seen_inputs) == 1
    assert len(seen_inputs[0]) == 1
    assert "STRICT SURGICAL EDIT OF THE PROVIDED REFERENCE LOGO IMAGE" in seen_prompts[0]
    assert "#E5E7EB" in seen_prompts[0]

    cmds = res["ghostPatch"]["commands"]
    bg_upd = next(
        c for c in cmds if c["commandId"] == "layer.update" and c["params"]["layerId"] == "bg-1"
    )
    assert bg_upd["params"]["data"]["fillHex"] == "#121318"
    hide_old = next(
        c
        for c in cmds
        if c["commandId"] == "layer.update" and c["params"]["layerId"] == "subj-old"
    )
    assert hide_old["params"]["visible"] is False
    assert not any(c["commandId"] == "text.create" for c in cmds)
    created_parts = [c for c in cmds if c["commandId"] == "layer.create"]
    assert len(created_parts) >= 2


def _make_chameleon_hexagon_logo_rgba() -> np.ndarray:
    """Dis altigen halka, ic rozet plakasi, goz, masa ve 3B kenarlardan olusan test logosu."""
    rgba = np.zeros((240, 240, 4), dtype=np.uint8)
    # 1. Dis altigen altin cerceve (arka planla ayrilmasi icin aradaki bosluk transparan)
    outer_pts = np.array(
        [[120, 10], [220, 65], [220, 175], [120, 230], [20, 175], [20, 65]],
        dtype=np.int32,
    )
    cv2.polylines(rgba, [outer_pts], True, (240, 184, 24, 255), thickness=10)

    # 2. Ic koyu kahverengi altigen rozet plakasi (#24160D)
    inner_pts = np.array(
        [[120, 34], [198, 76], [198, 164], [120, 206], [42, 164], [42, 76]],
        dtype=np.int32,
    )
    cv2.fillPoly(rgba, [inner_pts], (36, 22, 13, 255))

    # 3. Bukalemun ust govde (#F0B818) + koyu halka icinde ayrik goz (#F5C418)
    cv2.rectangle(rgba, (75, 58), (165, 102), (240, 184, 24, 255), thickness=-1)
    cv2.circle(rgba, (148, 78), 11, (20, 12, 8, 255), thickness=-1)
    cv2.circle(rgba, (148, 78), 7, (245, 196, 24, 255), thickness=-1)

    # 4. Bukalemun-masa arasi koyu kontur bariyeri (#1A100A)
    cv2.rectangle(rgba, (68, 103), (172, 110), (26, 16, 10, 255), thickness=-1)

    # 5. Masa ust tabla (altin) + sol & sag kahverengi 3B kenarlar (#7A4B22)
    cv2.rectangle(rgba, (68, 111), (172, 132), (240, 184, 24, 255), thickness=-1)
    cv2.rectangle(rgba, (56, 116), (67, 146), (122, 75, 34, 255), thickness=-1)
    cv2.rectangle(rgba, (173, 116), (184, 146), (122, 75, 34, 255), thickness=-1)

    # 6. M ayak alt kisim (kehribar-altin) koyu cizgiyle ayrili
    cv2.rectangle(rgba, (76, 138), (104, 188), (218, 158, 12, 255), thickness=-1)
    cv2.rectangle(rgba, (136, 138), (164, 188), (218, 158, 12, 255), thickness=-1)
    return rgba


def test_split_graphic_anatomical_facets_and_hole_free_backing() -> None:
    from api.vision.layer_decomposer import split_graphic_into_sublayers

    rgba = _make_chameleon_hexagon_logo_rgba()
    parts = split_graphic_into_sublayers(rgba, base_name="Masabaşı")

    # Duz kesik olmadan dis cerceve, ic zemin, goz, kahverengi kenarlar ve govde/ayaklar ayrilmali
    assert len(parts) >= 6

    outer = next((p for p in parts if p.get("semanticRole") == "outer_frame"), None)
    assert outer is not None
    # Dis altigen cerceve tek parca halinde ustten alta uzanmali (yatay kesik olmamali)
    assert outer["bbox"][3] >= 200

    backing = next((p for p in parts if p.get("semanticRole") == "backing_plate"), None)
    assert backing is not None
    override = backing.get("override_rgba")
    assert isinstance(override, np.ndarray)
    # Ic altigen rozet plakasinin tam ortasinda siyah delik bulunmamali (opak kahverengi dolgu)
    assert int(override[95, 120, 3]) == 255
    assert int(override[95, 120, 0]) > 20

    eyes = [p for p in parts if p.get("semanticRole") == "eye_detail"]
    bevels = [p for p in parts if p.get("semanticRole") == "bevel_side"]
    assert len(eyes) >= 1
    assert len(bevels) >= 2


@pytest.mark.asyncio
async def test_decompose_logo_vector_parts_returns_svg_layers() -> None:
    from api.vision.layer_decomposer import LayerDecomposer

    rgba = _make_chameleon_hexagon_logo_rgba()
    decomposer = LayerDecomposer()
    result = await decomposer.decompose_image(rgba, selected_items=["logo_vector_parts"])
    layers = result["layers"]
    assert len(layers) >= 6
    assert all(layer["type"] == "vector" for layer in layers)
    for layer in layers:
        svg = layer.get("svgMarkup", "")
        assert "<svg" in svg
        assert 'fill-rule="evenodd"' in svg
        assert 'd="M' in svg
        fill_hex = str(layer.get("fillHex", ""))
        assert fill_hex.startswith("#") and len(fill_hex) == 7


@pytest.mark.asyncio
async def test_vlm_sam2_vtracer_whole_object_and_ghost_free_plate_decomposition(
    db_session_factory: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from fastapi.testclient import TestClient

    # Cok tonlu bukalemun + goz + masa + kenarlar + altigen rozet + dis altigen + yazi (320x320)
    rgba = np.full((320, 320, 4), (18, 22, 30, 255), dtype=np.uint8)
    outer_pts = np.array(
        [[160, 12], [295, 80], [295, 220], [160, 275], [25, 220], [25, 80]],
        dtype=np.int32,
    )
    cv2.polylines(rgba, [outer_pts], True, (240, 184, 24, 255), thickness=10)
    inner_pts = np.array(
        [[160, 32], [268, 88], [268, 208], [160, 255], [52, 208], [52, 88]],
        dtype=np.int32,
    )
    cv2.fillPoly(rgba, [inner_pts], (36, 22, 13, 255))

    # Cok tonlu bukalemun: parlak sari + orta kehribar + koyu kahve golge + ayrik goz
    cv2.rectangle(rgba, (96, 62), (224, 92), (245, 199, 34, 255), thickness=-1)
    cv2.rectangle(rgba, (100, 92), (214, 114), (198, 139, 18, 255), thickness=-1)
    cv2.rectangle(rgba, (150, 114), (218, 124), (122, 75, 34, 255), thickness=-1)
    cv2.circle(rgba, (198, 82), 11, (20, 12, 8, 255), thickness=-1)
    cv2.circle(rgba, (198, 82), 7, (255, 224, 66, 255), thickness=-1)

    # Masa + sol/sag kahverengi kenarlar + M ayak
    cv2.rectangle(rgba, (88, 132), (232, 158), (232, 178, 4, 255), thickness=-1)
    cv2.rectangle(rgba, (74, 138), (87, 174), (122, 75, 34, 255), thickness=-1)
    cv2.rectangle(rgba, (233, 138), (246, 174), (122, 75, 34, 255), thickness=-1)
    cv2.rectangle(rgba, (100, 165), (132, 226), (209, 150, 10, 255), thickness=-1)
    cv2.rectangle(rgba, (188, 165), (220, 226), (209, 150, 10, 255), thickness=-1)

    # Altta ayrik harflerden olusan MASABASI yazisi
    for hx in (70, 105, 140, 175, 210, 245):
        cv2.rectangle(rgba, (hx, 286), (hx + 20, 310), (240, 184, 24, 255), thickness=-1)

    ok_enc, enc_buf = cv2.imencode(".png", cv2.cvtColor(rgba, cv2.COLOR_RGBA2BGRA))
    assert ok_enc
    logo_b64 = base64.b64encode(enc_buf.tobytes()).decode("ascii")

    vlm_objects = {
        "objects": [
            {
                "id": "plate_hex",
                "label": "İç Kahverengi Altıgen Plaka",
                "kind": "backing_plate",
                "shape_hint": "hexagon",
                "box_2d": [100, 160, 800, 840],
                "positive_points": [[210, 500], [500, 220]],
                "parent_id": None,
                "z_order": 1,
            },
            {
                "id": "outer_hex",
                "label": "Dış Altıgen Çerçeve",
                "kind": "hollow_frame",
                "shape_hint": "hexagon",
                "box_2d": [30, 70, 870, 930],
                "positive_points": [[40, 500], [500, 80], [500, 920], [860, 500]],
                "parent_id": None,
                "z_order": 2,
            },
            {
                "id": "chameleon",
                "label": "Bukalemun Figürü",
                "kind": "graphic_object",
                "shape_hint": "organic",
                "box_2d": [190, 295, 390, 705],
                "positive_points": [[240, 420], [320, 460]],
                "parent_id": None,
                "z_order": 5,
            },
            {
                "id": "chameleon_eye",
                "label": "Bukalemunun Gözü",
                "kind": "sub_part",
                "shape_hint": "circle",
                "box_2d": [225, 585, 288, 650],
                "positive_points": [[256, 618]],
                "parent_id": "chameleon",
                "z_order": 9,
            },
            {
                "id": "table_top",
                "label": "Masa Üst Tablası",
                "kind": "graphic_object",
                "shape_hint": "rect",
                "box_2d": [410, 272, 498, 728],
                "positive_points": [[450, 500]],
                "parent_id": None,
                "z_order": 4,
            },
            {
                "id": "bevel_left",
                "label": "Sol Kahverengi Kenar",
                "kind": "sub_part",
                "shape_hint": "rect",
                "box_2d": [430, 228, 548, 274],
                "positive_points": [[485, 250]],
                "parent_id": None,
                "z_order": 6,
            },
            {
                "id": "bevel_right",
                "label": "Sağ Kahverengi Kenar",
                "kind": "sub_part",
                "shape_hint": "rect",
                "box_2d": [430, 726, 548, 772],
                "positive_points": [[485, 750]],
                "parent_id": None,
                "z_order": 6,
            },
            {
                "id": "m_legs",
                "label": "M Harfi Ayaklar",
                "kind": "graphic_object",
                "shape_hint": "organic",
                "box_2d": [512, 310, 710, 690],
                "positive_points": [[600, 360], [600, 640]],
                "parent_id": None,
                "z_order": 3,
            },
            {
                "id": "brand_text",
                "label": "Yazı · MASABAŞI",
                "kind": "text_block",
                "shape_hint": "text",
                "box_2d": [885, 210, 975, 840],
                "positive_points": [[930, 500]],
                "parent_id": None,
                "z_order": 10,
            },
        ]
    }

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": json.dumps(vlm_objects, ensure_ascii=False),
                        }
                    }
                ]
            },
        )

    log_repo = LogRepository(session_factory=db_session_factory)
    proxy = AntigravityProxyClient(transport=httpx.MockTransport(handler), log_repo=log_repo)
    app, _ = _build_test_app(db_session_factory, proxy, monkeypatch)
    client = TestClient(app)

    det_resp = client.post(
        "/api/vision/detect-objects",
        json={"projectId": "proj-vlm-sam2", "imagePngB64": logo_b64, "granularity": "detailed"},
    )
    assert det_resp.status_code == 200
    det_body = det_resp.json()
    assert len(det_body["objects"]) == 9
    assert det_body["sam2Available"] is True

    dec_resp = client.post(
        "/api/vision/decompose",
        json={
            "projectId": "proj-vlm-sam2",
            "imagePngB64": logo_b64,
            "selectedItems": ["logo_vector_parts"],
        },
    )
    assert dec_resp.status_code == 200
    layers = dec_resp.json()["layers"]
    by_id = {layer["id"]: layer for layer in layers}

    cham = by_id["chameleon"]
    assert cham["type"] == "vector"
    assert cham["bbox"][2] >= 110
    assert cham["svgMarkup"].count("<path") >= 2
    cham_rgba = _decode_b64_rgba(cham["rgba_b64"])
    assert int(cham_rgba[:, :, 3].max()) == 255

    plate = by_id["plate_hex"]
    assert plate["fill_method"] == "backing_plate_complete"
    assert 'fill-rule="evenodd"' in plate["svgMarkup"]
    assert 'd="M' in plate["svgMarkup"]
    plate_rgba = _decode_b64_rgba(plate["rgba_b64"])
    ph, pw = plate_rgba.shape[:2]
    center_rgba = plate_rgba[ph // 3 : (2 * ph) // 3, pw // 3 : (2 * pw) // 3]
    opaque_center = center_rgba[:, :, :3][center_rgba[:, :, 3] > 0].astype(np.float32)
    assert len(opaque_center) > 100
    assert float(np.mean(np.std(opaque_center, axis=0))) < 2.0

    txt = by_id["brand_text"]
    assert txt["bbox"][2] >= 180

    outer = by_id["outer_hex"]
    assert outer["bbox"][2] >= 250
    assert outer["bbox"][3] >= 240



def _make_overlap_shadow_scene() -> np.ndarray:
    img = np.full((240, 240, 4), (18, 22, 30, 255), dtype=np.uint8)
    hexp = np.array(
        [[120, 10], [225, 65], [225, 190], [120, 235], [15, 190], [15, 65]], np.int32
    )
    cv2.fillPoly(img, [hexp], (36, 22, 13, 255))
    cv2.rectangle(img, (60, 120), (180, 140), (232, 178, 4, 255), -1)
    cv2.rectangle(img, (80, 70), (160, 104), (245, 199, 34, 255), -1)
    cv2.rectangle(img, (100, 105), (112, 130), (238, 186, 20, 255), -1)
    cv2.rectangle(img, (80, 150), (140, 205), (220, 160, 10, 255), -1)
    cv2.rectangle(img, (141, 150), (160, 205), (44, 28, 16, 255), -1)
    return img


_OVERLAP_OBJECTS: list[dict[str, Any]] = [
    {
        "id": "plate",
        "label": "Plaka",
        "kind": "backing_plate",
        "bbox": [15, 10, 211, 226],
        "positive_points_xy": [[40, 80]],
        "z_order": 1,
    },
    {
        "id": "table",
        "label": "Masa",
        "kind": "graphic_object",
        "bbox": [60, 118, 121, 23],
        "positive_points_xy": [[70, 130], [170, 130]],
        "z_order": 4,
    },
    {
        "id": "cham",
        "label": "Bukalemun",
        "kind": "graphic_object",
        "bbox": [80, 70, 81, 61],
        "positive_points_xy": [[120, 85], [106, 112]],
        "z_order": 5,
    },
    {
        "id": "m",
        "label": "M",
        "kind": "graphic_object",
        "bbox": [80, 150, 81, 56],
        "positive_points_xy": [[110, 175], [150, 175]],
        "z_order": 3,
    },
]


def _layers_to_canvases(layers: list[dict[str, Any]], size: int) -> dict[str, np.ndarray]:
    from api.vision.layer_decomposer import decode_png_b64_to_rgba

    out: dict[str, np.ndarray] = {}
    for layer in layers:
        bx, by, bw, bh = layer["bbox"]
        canvas = np.zeros((size, size, 4), dtype=np.uint8)
        canvas[by : by + bh, bx : bx + bw] = decode_png_b64_to_rgba(layer["rgba_b64"])
        out[layer["id"]] = canvas
    return out


@pytest.mark.asyncio
async def test_sam_ownership_keeps_shadows_legs_and_completes_hidden_table() -> None:
    from api.vision.layer_decomposer import LayerDecomposer

    img = _make_overlap_shadow_scene()
    res = await LayerDecomposer().decompose_semantic_objects(
        img, planned_objects=[dict(o) for o in _OVERLAP_OBJECTS]
    )
    canv = _layers_to_canvases(res["layers"], 240)
    by_id = {layer["id"]: layer for layer in res["layers"]}

    # 1. Plaka rengine benzeyen koyu M golgesi M katmaninda kalmali (eskiden siliniyordu)
    shadow = np.zeros((240, 240), dtype=bool)
    shadow[150:206, 141:161] = True
    assert float((canv["m"][:, :, 3][shadow] > 0).mean()) >= 0.9

    # 2. Masanin kutusuna giren bacak bukalemunda kalmali (eskiden masaya gidiyordu)
    leg = np.zeros((240, 240), dtype=bool)
    leg[105:131, 100:113] = True
    assert float((canv["cham"][:, :, 3][leg] > 0).mean()) >= 0.9

    # 3. Bacagin arkasinda kalan masa yuzeyi masa rengiyle tamamlanmali
    assert by_id["table"]["fill_method"] == "amodal_complete"
    px = canv["table"][125, 106]
    assert int(px[3]) == 255
    assert abs(int(px[0]) - 232) < 30 and abs(int(px[1]) - 178) < 30

    # 4. Obje katmanlarinda plaka halesi olmamali (kutu objeye siki oturmali)
    assert by_id["table"]["bbox"][1] >= 116
    assert by_id["m"]["bbox"][0] >= 76

    qa = res["quality_report"]
    assert qa["orphan_ratio"] < 0.01


class _CriticProxy:
    """Ilk kontrolde bukalemuna eksik parca raporlayan, sonra temiz donen sahte VLM."""

    def __init__(self) -> None:
        self.critic_calls = 0

    async def chat_completions(
        self, messages: list[dict[str, Any]], **_kwargs: Any
    ) -> dict[str, Any]:
        self.critic_calls += 1
        if self.critic_calls == 1:
            payload = {
                "issues": [
                    {
                        "layer_index": 3,
                        "problem": "missing_part",
                        "add_points": [[480, 440]],
                        "remove_points": [],
                        "note": "bacak eksik",
                    }
                ]
            }
        else:
            payload = {"issues": []}
        return {"choices": [{"message": {"content": json.dumps(payload)}}]}

    async def generate_image(self, *_args: Any, **_kwargs: Any) -> Any:
        from api.core.exceptions import ProviderError

        raise ProviderError("test: gorsel uretim kapali")


@pytest.mark.asyncio
async def test_quality_loop_runs_vlm_critic_and_repairs_flagged_layer() -> None:
    from api.vision.layer_decomposer import LayerDecomposer

    proxy = _CriticProxy()
    decomposer = LayerDecomposer(proxy_client=proxy)  # type: ignore[arg-type]
    res = await decomposer.decompose_semantic_objects(
        _make_overlap_shadow_scene(), planned_objects=[dict(o) for o in _OVERLAP_OBJECTS]
    )
    qa = res["quality_report"]
    assert proxy.critic_calls >= 2
    assert qa["rounds"] >= 1
    assert "cham" in qa["repaired_layers"]
    assert any(i["source"] == "vlm" and i["layer_id"] == "cham" for i in qa["issues_found"])
    assert qa["remaining_issues"] == []
    canv = _layers_to_canvases(res["layers"], 240)
    leg = np.zeros((240, 240), dtype=bool)
    leg[105:131, 100:113] = True
    assert float((canv["cham"][:, :, 3][leg] > 0).mean()) >= 0.9
