"""OtoResim Faz 6 testleri: T27 poz eskizi, T28 1.6x crop-stitch, T29 ust parmak maskesi."""

from __future__ import annotations

import base64
import io
import math

import cv2
import httpx
import numpy as np
import pytest
from api.db.log_repository import LogRepository
from api.db.models import AIRequestLog
from api.main import create_app
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.routers.character_router import get_log_repository, get_proxy_client
from api.routers.character_router import router as character_router
from api.vision.crop_stitch import (
    compute_context_crop_box,
    extract_character_pose_from_sketch,
    extract_upper_finger_mask,
    stitch_hand_grip,
)
from httpx import ASGITransport, AsyncClient
from PIL import Image
from sqlalchemy import select


def _encode_png_b64(rgba: np.ndarray) -> str:
    buf = io.BytesIO()
    Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _decode_b64_rgba(b64_str: str) -> np.ndarray:
    raw = base64.b64decode(b64_str)
    with Image.open(io.BytesIO(raw)) as img:
        return np.asarray(img.convert("RGBA"), dtype=np.uint8)


def _build_character_and_prop(
    size: int = 256,
) -> tuple[np.ndarray, np.ndarray, tuple[int, int, int, int]]:
    """256x256 tuvalde karakter (govde + kol + el) ve bagimsiz kilic/prop katmani olusturur."""
    character = np.zeros((size, size, 4), dtype=np.uint8)
    # Tuvalin farkli yerlerinde icerik (crop disi alanlarin korundugunu test etmek icin)
    cv2.rectangle(character, (20, 20), (70, 220), (65, 95, 165, 255), thickness=-1)
    cv2.circle(character, (210, 45), 22, (230, 180, 145, 255), thickness=-1)
    # Sag kol + el bolgesi (96, 96, 40, 40) cevresinde
    cv2.rectangle(character, (60, 102), (108, 128), (75, 105, 175, 255), thickness=-1)
    cv2.circle(character, (116, 116), 18, (226, 174, 138, 255), thickness=-1)

    prop = np.zeros((size, size, 4), dtype=np.uint8)
    # Kilic kabzasi (hand_bbox icinde) ve namlusu (yukari uzanan)
    cv2.rectangle(prop, (110, 42), (122, 148), (110, 125, 150, 255), thickness=-1)
    cv2.rectangle(prop, (98, 98), (134, 106), (175, 145, 70, 255), thickness=-1)

    hand_bbox = (96, 96, 40, 40)
    return character, prop, hand_bbox


def _build_test_app(
    db_session_factory,
    proxy_client: AntigravityProxyClient,
    monkeypatch,
):
    app = create_app()
    if not any(getattr(route, "path", None) == "/api/vision/crop-stitch" for route in app.routes):
        app.include_router(character_router)

    log_repo = LogRepository(session_factory=db_session_factory)
    app.dependency_overrides[get_log_repository] = lambda: log_repo
    app.dependency_overrides[get_proxy_client] = lambda: proxy_client
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    return app, log_repo


def test_t27_extract_character_pose_from_sketch() -> None:
    sketch = np.zeros((200, 200, 4), dtype=np.uint8)
    # Kirmizi sag kol (#FF0000): (40, 60) -> (100, 90)
    cv2.line(sketch, (40, 60), (100, 90), (255, 0, 0, 255), thickness=6)
    # Yesil sol kol (#00C853): (150, 50) -> (120, 120)
    cv2.line(sketch, (150, 50), (120, 120), (0, 200, 83, 255), thickness=6)
    # Mavi prop ekseni (#0066FF): (95, 140) -> (155, 80)
    cv2.arrowedLine(sketch, (95, 140), (155, 80), (0, 102, 255, 255), thickness=5, tipLength=0.25)

    pose = extract_character_pose_from_sketch(sketch)

    assert pose["right_arm"] is not None
    assert pose["left_arm"] is not None
    assert pose["prop_axis"] is not None
    assert pose["right_arm"]["color_hex"] == "#FF0000"
    assert pose["left_arm"]["color_hex"] == "#00C853"
    assert pose["prop_axis"]["color_hex"] == "#0066FF"

    assert pose["right_arm_angle_deg"] is not None
    assert pose["left_arm_angle_deg"] is not None
    assert pose["prop_angle_deg"] is not None
    assert -180.0 <= pose["right_arm_angle_deg"] <= 180.0
    assert -180.0 <= pose["left_arm_angle_deg"] <= 180.0
    assert -180.0 <= pose["prop_angle_deg"] <= 180.0

    # Sag kol yaklasik atan2(30, 60) ~= 26.57 derece
    expected_right = math.degrees(math.atan2(30, 60))
    assert abs(pose["right_arm_angle_deg"] - expected_right) < 10.0

    assert isinstance(pose["pose_description"], str)
    assert "right_arm" in pose["pose_description"]
    assert "left_arm" in pose["pose_description"]
    assert "prop_axis" in pose["pose_description"]

    empty = np.zeros((64, 64, 4), dtype=np.uint8)
    empty_pose = extract_character_pose_from_sketch(empty)
    assert empty_pose["right_arm"] is None
    assert empty_pose["left_arm"] is None
    assert empty_pose["prop_axis"] is None
    assert empty_pose["right_arm_angle_deg"] is None
    assert "no pose" in empty_pose["pose_description"].lower()


def test_t28_compute_context_crop_box_and_clamping() -> None:
    crop_box = compute_context_crop_box(
        (96, 96, 40, 40), canvas_width=256, canvas_height=256, scale=1.6
    )
    assert crop_box == (84, 84, 64, 64)
    # Merkez ayni kalmali: (96+20, 96+20) == (84+32, 84+32) == (116, 116)
    cx, cy, cw, ch = crop_box
    assert cw == 64 and ch == 64
    assert cx + cw / 2.0 == pytest.approx(96 + 40 / 2.0)
    assert cy + ch / 2.0 == pytest.approx(96 + 40 / 2.0)

    # Kenara yakin kutuda tuval sinirlarina temiz kirpma
    edge_box = compute_context_crop_box(
        (2, 4, 40, 40), canvas_width=128, canvas_height=128, scale=1.6
    )
    ex, ey, ew, eh = edge_box
    assert ex == 0 and ey == 0
    assert ew == 64 and eh == 64


async def test_t28_stitch_hand_grip_zero_outside_diff_mocked_and_fallback(
    db_session_factory,
    monkeypatch,
) -> None:
    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)

    character_rgba, prop_rgba, hand_bbox = _build_character_and_prop(256)
    character_orig = character_rgba.copy()
    prop_orig = prop_rgba.copy()

    # Mock AI ciktisi: 64x64 crop icinde prop uzerine sarili parmaklar cizer
    cx, cy, cw, ch = compute_context_crop_box(hand_bbox, 256, 256, scale=1.6)
    assert (cx, cy, cw, ch) == (84, 84, 64, 64)

    ai_crop = np.zeros((ch, cw, 4), dtype=np.uint8)
    ai_crop[:, :] = character_rgba[cy : cy + ch, cx : cx + cw]
    # AI crop icinde prop ve ustune kivrilan parlak ten rengi parmaklar
    prop_crop = prop_rgba[cy : cy + ch, cx : cx + cw]
    prop_px = prop_crop[:, :, 3] > 0
    ai_crop[prop_px] = prop_crop[prop_px]
    for fy in (26, 32, 38, 44):
        cv2.line(ai_crop, (20, fy), (44, fy), (235, 182, 145, 255), thickness=3)

    ai_b64 = _encode_png_b64(ai_crop)
    captured_urls: list[str] = []

    def ok_handler(request: httpx.Request) -> httpx.Response:
        captured_urls.append(str(request.url))
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [{"inlineData": {"mimeType": "image/png", "data": ai_b64}}]
                        }
                    }
                ]
            },
        )

    proxy = AntigravityProxyClient(
        base_url="http://127.0.0.1:8045/v1",
        api_key="test-key",
        transport=httpx.MockTransport(ok_handler),
        log_repo=log_repo,
    )

    ai_res = await stitch_hand_grip(
        character_rgba=character_rgba,
        prop_rgba=prop_rgba,
        hand_bbox=hand_bbox,
        prompt_hint="Curl fingers over sword hilt",
        proxy_client=proxy,
        feather_px=12,
    )

    assert ai_res["crop_box"] == (84, 84, 64, 64)
    assert ai_res["outside_max_diff"] == 0
    assert ai_res["model_used"] == "gemini-3.1-flash-image"
    assert len(captured_urls) == 1
    assert "gemini-3.1-flash-image:generateContent" in captured_urls[0]

    # Crop sinirinda (feather_px=12, dist=0) karakter pikselleri birebir korunmali
    stitched_ai = ai_res["stitched_character_rgba"]
    assert np.array_equal(stitched_ai[cy, cx : cx + cw], character_orig[cy, cx : cx + cw])
    assert np.array_equal(
        stitched_ai[cy + ch - 1, cx : cx + cw], character_orig[cy + ch - 1, cx : cx + cw]
    )

    # Crop disi piksellerde KESINLIKLE 0 fark olmali
    outside_mask = np.ones((256, 256), dtype=bool)
    outside_mask[cy : cy + ch, cx : cx + cw] = False
    assert np.array_equal(stitched_ai[outside_mask], character_orig[outside_mask])
    assert (
        int(
            np.max(
                np.abs(
                    stitched_ai[outside_mask].astype(int) - character_orig[outside_mask].astype(int)
                )
            )
        )
        == 0
    )

    # Prop katmani asla degismemis olmali
    assert np.array_equal(prop_rgba, prop_orig)

    # Deterministik fallback (proxy_client=None) testi
    det_res = await stitch_hand_grip(
        character_rgba=character_rgba,
        prop_rgba=prop_rgba,
        hand_bbox=hand_bbox,
        proxy_client=None,
        feather_px=12,
    )
    assert det_res["crop_box"] == (84, 84, 64, 64)
    assert det_res["outside_max_diff"] == 0
    assert det_res["model_used"] == "deterministic-finger-wrap"
    assert np.array_equal(
        det_res["stitched_character_rgba"][outside_mask], character_orig[outside_mask]
    )

    # Proxy 500 hatasinda deterministik fallback devreye girmeli
    def fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "upstream error"})

    failing_proxy = AntigravityProxyClient(
        transport=httpx.MockTransport(fail_handler),
        log_repo=log_repo,
    )
    fallback_res = await stitch_hand_grip(
        character_rgba=character_rgba,
        prop_rgba=prop_rgba,
        hand_bbox=hand_bbox,
        proxy_client=failing_proxy,
        feather_px=12,
    )
    assert fallback_res["outside_max_diff"] == 0
    assert fallback_res["model_used"] == "deterministic-finger-wrap"
    assert np.array_equal(
        fallback_res["stitched_character_rgba"][outside_mask], character_orig[outside_mask]
    )

    async with db_session_factory() as session:
        ai_logs = (await session.execute(select(AIRequestLog))).scalars().all()
        assert any(a.model_name == "gemini-3.1-flash-image" and a.success for a in ai_logs)
        assert any(a.model_name == "gemini-3.1-flash-image" and not a.success for a in ai_logs)


async def test_t29_upper_finger_mask_and_prop_independence(
    db_session_factory,
    monkeypatch,
) -> None:
    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)

    # 1) Dogrudan extract_upper_finger_mask birim testi
    char_before = np.zeros((64, 64, 4), dtype=np.uint8)
    char_before[20:44, 10:28] = [225, 175, 140, 255]

    prop_crop = np.zeros((64, 64, 4), dtype=np.uint8)
    prop_crop[8:56, 26:38] = [100, 115, 140, 255]

    stitched_crop = np.zeros((64, 64, 4), dtype=np.uint8)
    stitched_crop[20:44, 10:28] = [225, 175, 140, 255]
    stitched_crop[8:56, 26:38] = [100, 115, 140, 255]
    # Kilicin ustune kivrilan 3 parmak
    for fy in (24, 30, 36):
        cv2.line(stitched_crop, (24, fy), (40, fy), (228, 176, 140, 255), thickness=3)

    finger_mask = extract_upper_finger_mask(char_before, stitched_crop, prop_crop)
    assert finger_mask.shape == (64, 64, 4)
    assert finger_mask.dtype == np.uint8

    prop_region = prop_crop[:, :, 3] > 0
    assert np.any(finger_mask[prop_region, 3] > 0)
    # Prop disindaki alanlarda maske sifir kalmali (sadece prop ustundeki parmak overlayi)
    assert np.all(finger_mask[~prop_region, 3] == 0)

    # 2) Uctan uca stitch_hand_grip uzerinden prop bagimsizligi testi
    character_rgba, prop_rgba, hand_bbox = _build_character_and_prop(256)
    prop_snapshot = prop_rgba.copy()

    res = await stitch_hand_grip(
        character_rgba=character_rgba,
        prop_rgba=prop_rgba,
        hand_bbox=hand_bbox,
        proxy_client=None,
        feather_px=12,
    )

    upper_mask = res["upper_finger_mask_rgba"]
    assert upper_mask.shape == prop_rgba.shape
    prop_canvas_region = prop_rgba[:, :, 3] > 0
    assert int(upper_mask[prop_canvas_region, 3].max()) > 0
    assert np.all(upper_mask[~prop_canvas_region, 3] == 0)
    assert np.array_equal(prop_rgba, prop_snapshot)


async def test_faz6_character_router_endpoints(db_session_factory, monkeypatch) -> None:
    character_rgba, prop_rgba, hand_bbox = _build_character_and_prop(256)
    cx, cy, cw, ch = compute_context_crop_box(hand_bbox, 256, 256, scale=1.6)

    ai_crop = np.zeros((ch, cw, 4), dtype=np.uint8)
    ai_crop[:, :] = character_rgba[cy : cy + ch, cx : cx + cw]
    prop_crop = prop_rgba[cy : cy + ch, cx : cx + cw]
    ai_crop[prop_crop[:, :, 3] > 0] = prop_crop[prop_crop[:, :, 3] > 0]
    cv2.line(ai_crop, (18, 30), (46, 30), (235, 180, 145, 255), thickness=4)
    cv2.line(ai_crop, (18, 38), (46, 38), (235, 180, 145, 255), thickness=4)
    ai_b64 = _encode_png_b64(ai_crop)

    def ok_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [{"inlineData": {"mimeType": "image/png", "data": ai_b64}}]
                        }
                    }
                ]
            },
        )

    proxy = AntigravityProxyClient(transport=httpx.MockTransport(ok_handler))
    app, _ = _build_test_app(db_session_factory, proxy, monkeypatch)

    sketch = np.zeros((160, 160, 4), dtype=np.uint8)
    cv2.line(sketch, (20, 30), (80, 60), (255, 0, 0, 255), thickness=5)
    cv2.line(sketch, (130, 30), (100, 90), (0, 200, 83, 255), thickness=5)
    cv2.arrowedLine(sketch, (70, 120), (120, 70), (0, 102, 255, 255), thickness=4, tipLength=0.25)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        pose_resp = await client.post(
            "/api/vision/character-pose",
            json={
                "projectId": "proj-faz6",
                "sketchPngB64": _encode_png_b64(sketch),
            },
        )
        assert pose_resp.status_code == 200
        pose_data = pose_resp.json()
        assert pose_data["rightArm"] is not None
        assert pose_data["leftArm"] is not None
        assert pose_data["propAxis"] is not None
        assert pose_data["rightArmAngleDeg"] is not None
        assert pose_data["leftArmAngleDeg"] is not None
        assert pose_data["propAngleDeg"] is not None
        assert "right_arm" in pose_data["poseDescription"]
        assert pose_data["correlationId"]

        stitch_resp = await client.post(
            "/api/vision/crop-stitch",
            json={
                "projectId": "proj-faz6",
                "targetLayerId": "layer-char-1",
                "propLayerId": "layer-sword-1",
                "characterPngB64": _encode_png_b64(character_rgba),
                "propPngB64": _encode_png_b64(prop_rgba),
                "handBbox": list(hand_bbox),
                "prompt": "Curl fingers around sword hilt",
            },
        )
        assert stitch_resp.status_code == 200
        stitch_data = stitch_resp.json()
        assert stitch_data["cropBox"] == [84, 84, 64, 64]
        assert stitch_data["outsideMaxDiff"] == 0
        assert stitch_data["modelUsed"] == "gemini-3.1-flash-image"
        assert stitch_data["targetLayerId"] == "layer-char-1"
        assert stitch_data["propLayerId"] == "layer-sword-1"
        assert stitch_data["correlationId"]

        stitched_decoded = _decode_b64_rgba(stitch_data["stitchedCharacterPngB64"])
        finger_decoded = _decode_b64_rgba(stitch_data["upperFingerMaskPngB64"])
        assert stitched_decoded.shape == character_rgba.shape
        assert finger_decoded.shape == prop_rgba.shape

        outside_mask = np.ones((256, 256), dtype=bool)
        outside_mask[cy : cy + ch, cx : cx + cw] = False
        assert np.array_equal(stitched_decoded[outside_mask], character_rgba[outside_mask])
        assert int(finger_decoded[prop_rgba[:, :, 3] > 0, 3].max()) > 0

        # Gecersiz boyut uyumsuzlugu -> 400 ValidationError
        small_prop = np.zeros((64, 64, 4), dtype=np.uint8)
        bad_resp = await client.post(
            "/api/vision/crop-stitch",
            json={
                "projectId": "proj-faz6",
                "characterPngB64": _encode_png_b64(character_rgba),
                "propPngB64": _encode_png_b64(small_prop),
                "handBbox": list(hand_bbox),
            },
        )
        assert bad_resp.status_code == 400
        assert bad_resp.json()["error"] == "VALIDATION_ERROR"
