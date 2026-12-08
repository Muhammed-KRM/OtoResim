"""OtoResim Faz 3 testleri: T19 karmasiklik esikli dolgu, T20 katman ayristirma ve /api/vision/*."""

from __future__ import annotations

import base64
import io
import json
import sys
from types import ModuleType
from typing import Any

import httpx
import numpy as np
import pytest
from api.db.log_repository import LogRepository
from api.main import create_app
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.routers.vision_router import get_log_repository, get_proxy_client
from api.routers.vision_router import router as vision_router
from api.vision.deterministic_fill import (
    DEFAULT_COMPLEXITY_THRESHOLD,
    compute_hole_complexity,
    fill_background_hole,
)
from api.vision.layer_decomposer import (
    LayerDecomposer,
    decode_png_b64_to_rgba,
    encode_rgba_to_png_b64,
)
from httpx import ASGITransport, AsyncClient
from PIL import Image


def _encode_rgb_png_b64(rgb: np.ndarray) -> str:
    buf = io.BytesIO()
    Image.fromarray(rgb, mode="RGB").save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _make_checkerboard(height: int, width: int, block: int = 12) -> np.ndarray:
    yy, xx = np.indices((height, width))
    pattern = ((yy // block) + (xx // block)) % 2
    img = np.zeros((height, width, 3), dtype=np.uint8)
    img[pattern == 0] = [32, 36, 44]
    img[pattern == 1] = [228, 224, 214]
    return img


def _make_sky_gradient(height: int, width: int) -> np.ndarray:
    t = np.linspace(0.0, 1.0, height, dtype=np.float32)[:, None]
    r = np.round(45.0 + 135.0 * t).astype(np.uint8)
    g = np.round(110.0 + 110.0 * t).astype(np.uint8)
    b = np.round(205.0 + 48.0 * t).astype(np.uint8)
    rgb = np.stack([r, g, b], axis=-1)
    return np.broadcast_to(rgb, (height, width, 3)).copy()


def test_t19_flat_wall_and_sky_gradient_bypass_ai() -> None:
    mask = np.zeros((192, 192), dtype=np.uint8)
    mask[72:120, 72:120] = 255

    ai_calls: list[tuple[int, int, int, int]] = []

    def mock_ai_fill(
        crop_rgb: np.ndarray,
        crop_mask: np.ndarray,
        crop_box: tuple[int, int, int, int],
    ) -> np.ndarray:
        ai_calls.append(crop_box)
        return crop_rgb

    # 1) Duz duvar
    flat_wall = np.full((192, 192, 3), [210, 204, 196], dtype=np.uint8)
    flat_wall[72:120, 72:120] = [20, 200, 30]
    flat_metrics = compute_hole_complexity(flat_wall, mask)
    assert flat_metrics["complexity_score"] < DEFAULT_COMPLEXITY_THRESHOLD

    flat_res = fill_background_hole(
        flat_wall,
        mask,
        threshold=DEFAULT_COMPLEXITY_THRESHOLD,
        ai_fill_fn=mock_ai_fill,
    )
    assert flat_res["method"] == "opencv"
    assert flat_res["ai_called"] is False
    assert len(ai_calls) == 0

    # 2) Yumusak gokyuzu gradyani
    sky = _make_sky_gradient(192, 192)
    sky_with_hole = sky.copy()
    sky_with_hole[72:120, 72:120] = [255, 0, 128]
    sky_metrics = compute_hole_complexity(sky_with_hole, mask)
    assert sky_metrics["complexity_score"] < DEFAULT_COMPLEXITY_THRESHOLD

    sky_res = fill_background_hole(
        sky_with_hole,
        mask,
        threshold=DEFAULT_COMPLEXITY_THRESHOLD,
        ai_fill_fn=mock_ai_fill,
    )
    assert sky_res["method"] == "opencv"
    assert sky_res["ai_called"] is False
    assert len(ai_calls) == 0

    # Inpainted delik gradyan rengine yakin olmali
    mean_diff = float(
        np.mean(
            np.abs(
                sky_res["filled_rgb"][72:120, 72:120].astype(np.float32)
                - sky[72:120, 72:120].astype(np.float32)
            )
        )
    )
    assert mean_diff < 12.0


def test_t19_complex_texture_falls_back_to_opencv_when_ai_is_none() -> None:
    checker = _make_checkerboard(160, 160, block=10)
    mask = np.zeros((160, 160), dtype=np.uint8)
    mask[56:104, 56:104] = 255

    metrics = compute_hole_complexity(checker, mask)
    assert metrics["complexity_score"] >= DEFAULT_COMPLEXITY_THRESHOLD

    res = fill_background_hole(checker, mask, ai_fill_fn=None)
    assert res["method"] == "opencv"
    assert res["ai_called"] is False
    assert res["filled_rgb"].shape == checker.shape


@pytest.mark.asyncio
async def test_t20_textured_decompose_calls_1_6x_ai_once_and_preserves_exact_pixels() -> None:
    bg = _make_checkerboard(192, 192, block=12)
    fg_mask = np.zeros((192, 192), dtype=np.uint8)
    fg_mask[68:116, 68:116] = 255

    # On plan nesne icine belirgin, benzersiz desen ciz
    source_rgba = np.dstack([bg, np.full((192, 192), 255, dtype=np.uint8)])
    yy, xx = np.indices((48, 48))
    badge_rgb = np.stack(
        [
            (180 + xx) % 255,
            (40 + yy * 3) % 255,
            (90 + xx + yy) % 255,
        ],
        axis=-1,
    ).astype(np.uint8)
    source_rgba[68:116, 68:116, :3] = badge_rgb

    metrics = compute_hole_complexity(source_rgba[:, :, :3], fg_mask)
    assert metrics["complexity_score"] >= DEFAULT_COMPLEXITY_THRESHOLD

    captured_calls: list[dict[str, Any]] = []

    def mock_ai_fill(
        crop_rgb: np.ndarray,
        crop_mask: np.ndarray,
        crop_box: tuple[int, int, int, int],
    ) -> np.ndarray:
        captured_calls.append(
            {
                "crop_shape": crop_rgb.shape,
                "mask_shape": crop_mask.shape,
                "crop_box": crop_box,
            }
        )
        # Kirpilan kutudaki gercek arka plani dondur
        x, y, w, h = crop_box
        return bg[y : y + h, x : x + w].copy()

    decomposer = LayerDecomposer(ai_fill_fn=mock_ai_fill)
    result = await decomposer.decompose_image(
        source_rgba,
        selected_items=[{"label": "hero_badge", "type": "foreground_object", "mask": fg_mask}],
    )

    assert len(captured_calls) == 1
    bx, by, bw, bh = captured_calls[0]["crop_box"]
    # 48 * 1.6 = 76.8 -> 77px baglam penceresi
    assert bw == int(round(48 * 1.6))
    assert bh == int(round(48 * 1.6))
    assert 0 <= bx and bx + bw <= 192
    assert 0 <= by and by + bh <= 192

    assert result["background_fill_method"] == "ai_1_6x"
    assert result["ai_called"] is True

    layers = result["layers"]
    assert len(layers) == 2
    assert layers[0]["type"] == "background"
    assert layers[0]["fill_method"] == "ai_1_6x"

    fg_layer = layers[1]
    assert fg_layer["label"] == "hero_badge"
    assert fg_layer["bbox"] == [68, 68, 48, 48]
    assert fg_layer["original_pixel_preserved"] is True

    extracted_rgba = decode_png_b64_to_rgba(fg_layer["rgba_b64"])
    crop_mask_bool = fg_mask[68:116, 68:116] > 0
    extracted_inside_mask = extracted_rgba[crop_mask_bool, :3]
    source_inside_mask = source_rgba[68:116, 68:116][crop_mask_bool, :3]
    assert np.array_equal(extracted_inside_mask, source_inside_mask) is True


@pytest.mark.asyncio
async def test_t20_auto_detect_z_order_proxy_and_offline_fallback() -> None:
    # Iki ayrik on plan nesnesi olan saydam sahne
    img = np.zeros((160, 160, 4), dtype=np.uint8)
    img[20:60, 20:60] = [220, 60, 60, 255]
    img[90:130, 90:130] = [60, 120, 230, 255]

    called_models: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        called_models.append(body["model"])
        return httpx.Response(
            200,
            json={"choices": [{"message": {"role": "assistant", "content": '{"order": [1, 0]}'}}]},
        )

    proxy_ok = AntigravityProxyClient(
        base_url="http://127.0.0.1:8045/v1",
        api_key="test-key",
        transport=httpx.MockTransport(handler),
    )
    decomposer = LayerDecomposer(proxy_client=proxy_ok)
    res_ok = await decomposer.decompose_image(img)

    assert res_ok["z_order_source"] == "proxy_fast"
    assert len(called_models) == 1
    assert "flash" in called_models[0]
    assert len(res_ok["layers"]) == 3
    # Proxy siralamasi [1, 0] -> alt nesne (90, 90) once gelmeli
    assert res_ok["layers"][1]["bbox"] == [90, 90, 40, 40]
    assert res_ok["layers"][2]["bbox"] == [20, 20, 40, 40]

    # Cevrimdisi / 502 proxy durumunda sezgisel yedek
    def fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(502, json={"error": "offline"})

    proxy_fail = AntigravityProxyClient(
        base_url="http://127.0.0.1:8045/v1",
        api_key="test-key",
        transport=httpx.MockTransport(fail_handler),
    )
    decomposer_offline = LayerDecomposer(proxy_client=proxy_fail)
    res_offline = await decomposer_offline.decompose_image(img)
    assert res_offline["z_order_source"] == "heuristic"
    assert len(res_offline["layers"]) == 3


@pytest.mark.asyncio
async def test_vision_router_endpoints(db_session_factory, monkeypatch) -> None:
    app = create_app()
    if not any(getattr(route, "path", None) == "/api/vision/decompose" for route in app.routes):
        app.include_router(vision_router)

    log_repo = LogRepository(session_factory=db_session_factory)
    proxy_client = AntigravityProxyClient(
        base_url="http://127.0.0.1:8045/v1",
        api_key="test-key",
        transport=httpx.MockTransport(lambda _req: httpx.Response(502)),
        log_repo=log_repo,
    )
    app.dependency_overrides[get_log_repository] = lambda: log_repo
    app.dependency_overrides[get_proxy_client] = lambda: proxy_client
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)

    # 1) /api/vision/decompose (gercek T19/T20 motoru ile)
    scene = _make_sky_gradient(128, 128)
    scene_rgba = np.dstack([scene, np.full((128, 128), 255, dtype=np.uint8)])
    scene_rgba[40:80, 40:80] = [240, 55, 45, 255]

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.post(
            "/api/vision/decompose",
            json={
                "projectId": "proj-vision-1",
                "imagePngB64": encode_rgba_to_png_b64(scene_rgba),
                "selectedItems": ["foreground_object", "background"],
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["correlationId"]
        assert body["backgroundPngB64"]
        assert len(body["layers"]) >= 2
        fg_layers = [layer for layer in body["layers"] if layer["type"] != "background"]
        assert fg_layers[0]["original_pixel_preserved"] is True

        # 2) /api/vision/sketch-to-layers ve /api/vision/relight lazy-import sozlesmesi
        fake_parser = ModuleType("api.vision.color_sketch_parser")
        fake_relight = ModuleType("api.vision.deterministic_relight")
        fake_ai_relight = ModuleType("api.vision.ai_relight")

        def _fake_parse(sketch_rgba: np.ndarray, _legend: Any = None) -> dict[str, Any]:
            mask = np.zeros(sketch_rgba.shape[:2], dtype=np.uint8)
            mask[10:30, 10:30] = 255
            return {
                "objects": [
                    {
                        "label": "red_subject",
                        "semantic_role": "object_focus",
                        "color_hex": "#FF0000",
                        "bbox": (10, 10, 20, 20),
                        "area_px": 400,
                        "mask": mask,
                    }
                ],
                "light_angle_deg": 35.0,
            }

        def _fake_det_relight(
            foreground_rgba: np.ndarray,
            _background_rgb: np.ndarray,
            **_kwargs: Any,
        ) -> dict[str, Any]:
            return {
                "relighted_rgba": foreground_rgba.copy(),
                "rim_color_hex": "#FFB86C",
                "target_lab": (70.0, 15.0, 25.0),
                "shadow_rgba": np.zeros_like(foreground_rgba),
            }

        async def _fake_ai_relight(
            _client: Any,
            foreground_rgba: np.ndarray,
            _background_rgb: np.ndarray,
            **_kwargs: Any,
        ) -> dict[str, Any]:
            return {
                "relighted_rgba": foreground_rgba.copy(),
                "model_used": "gemini-3.1-flash-image",
            }

        fake_parser.parse_sketch_and_lighting = _fake_parse  # type: ignore[attr-defined]
        fake_relight.apply_deterministic_relight = _fake_det_relight  # type: ignore[attr-defined]
        fake_ai_relight.run_ai_relight = _fake_ai_relight  # type: ignore[attr-defined]

        monkeypatch.setitem(sys.modules, "api.vision.color_sketch_parser", fake_parser)
        monkeypatch.setitem(sys.modules, "api.vision.deterministic_relight", fake_relight)
        monkeypatch.setitem(sys.modules, "api.vision.ai_relight", fake_ai_relight)

        sketch_rgba = np.zeros((64, 64, 4), dtype=np.uint8)
        sketch_rgba[10:30, 10:30] = [255, 0, 0, 255]
        bg_rgb = np.full((64, 64, 3), [250, 190, 120], dtype=np.uint8)

        sketch_resp = await client.post(
            "/api/vision/sketch-to-layers",
            json={
                "projectId": "proj-vision-1",
                "sketchPngB64": encode_rgba_to_png_b64(sketch_rgba),
                "backgroundPngB64": _encode_rgb_png_b64(bg_rgb),
                "legend": [{"colorHex": "#FF0000", "label": "red_subject"}],
            },
        )
        assert sketch_resp.status_code == 200
        sketch_data = sketch_resp.json()
        assert sketch_data["lightAngleDeg"] == 35.0
        assert len(sketch_data["layers"]) == 1
        assert sketch_data["layers"][0]["label"] == "red_subject"

        relight_live_resp = await client.post(
            "/api/vision/relight",
            json={
                "projectId": "proj-vision-1",
                "foregroundPngB64": encode_rgba_to_png_b64(sketch_rgba),
                "backgroundPngB64": _encode_rgb_png_b64(bg_rgb),
                "mode": "live",
                "bbox": [10, 10, 20, 20],
                "lightAngleDeg": 35.0,
                "strength": 0.7,
            },
        )
        assert relight_live_resp.status_code == 200
        assert relight_live_resp.json()["rimColorHex"] == "#FFB86C"
        assert relight_live_resp.json()["mode"] == "live"

        relight_ai_resp = await client.post(
            "/api/vision/relight",
            json={
                "projectId": "proj-vision-1",
                "foregroundPngB64": encode_rgba_to_png_b64(sketch_rgba),
                "backgroundPngB64": _encode_rgb_png_b64(bg_rgb),
                "mode": "ai",
            },
        )
        assert relight_ai_resp.status_code == 200
        assert relight_ai_resp.json()["mode"] == "ai"
        assert relight_ai_resp.json()["rimColorHex"] == "#FABE78"
