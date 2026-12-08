"""OtoResim Faz 3 testleri: T16 renk kodlu eskiz, T17 CIE-LAB relight, T18 2-gorsel AI relight."""

from __future__ import annotations

import base64
import io
import math
from typing import Any

import cv2
import httpx
import numpy as np
from api.db.log_repository import LogRepository
from api.db.models import AIRequestLog, SystemLog
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.vision.ai_relight import run_ai_relight
from api.vision.color_sketch_parser import (
    LegendEntry,
    extract_color_regions,
    parse_sketch_and_lighting,
)
from api.vision.deterministic_relight import apply_deterministic_relight
from PIL import Image
from sqlalchemy import select


def _rgb_to_lab_f32(rgb_u8: np.ndarray) -> np.ndarray:
    """uint8 RGB goruntuyu standart CIE-LAB (L*:0..100, a*/b*:-128..127) uzayina cevirir."""
    return cv2.cvtColor(rgb_u8.astype(np.float32) / 255.0, cv2.COLOR_RGB2LAB)


def _encode_png_b64(rgba_or_rgb: np.ndarray) -> str:
    mode = "RGBA" if rgba_or_rgb.shape[2] == 4 else "RGB"
    buf = io.BytesIO()
    Image.fromarray(rgba_or_rgb, mode=mode).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def test_t16_extract_color_regions_and_light_angle() -> None:
    canvas = np.zeros((160, 160, 4), dtype=np.uint8)

    # Kirmizi daire (nesne 1)
    cv2.circle(canvas, (45, 50), 20, (255, 0, 0, 255), thickness=-1)
    # Yesil dikdortgen (nesne 2)
    cv2.rectangle(canvas, (95, 95), (140, 145), (0, 200, 83, 255), thickness=-1)
    # Mavi diyagonal isik oku (40, 110) -> (110, 40) (~ -45 derece) veya (15, 20) -> (95, 80)
    cv2.arrowedLine(
        canvas,
        (15, 115),
        (95, 145),
        (0, 102, 255, 255),
        thickness=4,
        tipLength=0.28,
    )

    regions = extract_color_regions(canvas)
    assert len(regions) == 2

    labels = {r["label"] for r in regions}
    assert labels == {"object_focus", "accessory"}

    for region in regions:
        x, y, w, h = region["bbox"]
        assert w > 15 and h > 15
        assert region["area_px"] > 200
        assert region["mask"].dtype == np.uint8
        assert set(np.unique(region["mask"]).tolist()).issubset({0, 255})
        assert region["light_angle_deg"] is not None

        # Tight bbox kontrolu: maskenin disinda sifir olmayan piksel kalmamali
        mask_ys, mask_xs = np.nonzero(region["mask"] > 0)
        assert int(mask_xs.min()) == x
        assert int(mask_ys.min()) == y
        assert int(mask_xs.max() - mask_xs.min() + 1) == w
        assert int(mask_ys.max() - mask_ys.min() + 1) == h

    expected_angle = math.degrees(math.atan2(145 - 115, 95 - 15))
    parsed = parse_sketch_and_lighting(canvas)
    assert parsed["region_count"] == 2
    assert len(parsed["objects"]) == 2
    assert parsed["light_angle_deg"] is not None
    assert abs(parsed["light_angle_deg"] - expected_angle) < 15.0


def test_t16_custom_legend_and_empty_sketch() -> None:
    empty = np.zeros((32, 32, 4), dtype=np.uint8)
    assert extract_color_regions(empty) == []
    parsed_empty = parse_sketch_and_lighting(empty)
    assert parsed_empty == {"objects": [], "light_angle_deg": None, "region_count": 0}

    sketch = np.zeros((80, 80, 4), dtype=np.uint8)
    cv2.rectangle(sketch, (10, 10), (35, 35), (255, 214, 0, 255), thickness=-1)
    cv2.arrowedLine(sketch, (45, 20), (70, 60), (0, 102, 255, 255), thickness=3, tipLength=0.3)

    custom_legend: list[dict[str, Any] | LegendEntry] = [
        {"colorHex": "#FFD600", "label": "sun_badge", "semanticRole": "object"},
        LegendEntry(color_hex="#0066FF", label="ray", semantic_role="light_direction"),
    ]
    parsed = parse_sketch_and_lighting(sketch, legend=custom_legend)  # type: ignore[arg-type]
    assert parsed["region_count"] == 1
    assert parsed["objects"][0]["label"] == "sun_badge"
    assert parsed["light_angle_deg"] is not None


def test_t17_deterministic_relight_shifts_lab_and_preserves_alpha() -> None:
    # Sicak turuncu arka plan
    bg_rgb = np.full((96, 96, 3), [255, 138, 36], dtype=np.uint8)

    # Soguk mavi on plan silueti (hem opak hem yari saydam kenar)
    fg_rgba = np.zeros((96, 96, 4), dtype=np.uint8)
    fg_rgba[20:76, 20:76] = [40, 105, 225, 160]
    fg_rgba[24:72, 24:72] = [35, 95, 230, 255]

    fg_mask = fg_rgba[:, :, 3] > 0
    before_lab = _rgb_to_lab_f32(fg_rgba[:, :, :3])
    before_mean_a = float(np.mean(before_lab[:, :, 1][fg_mask]))
    before_mean_b = float(np.mean(before_lab[:, :, 2][fg_mask]))

    res = apply_deterministic_relight(
        fg_rgba,
        bg_rgb,
        bbox=(16, 16, 64, 64),
        light_angle_deg=45.0,
        strength=0.7,
        rim_intensity=0.35,
        shadow_opacity=0.45,
    )

    relighted = res["relighted_rgba"]
    target_l, target_a, target_b = res["target_lab"]
    assert relighted.shape == fg_rgba.shape
    assert relighted.dtype == np.uint8
    assert res["rim_color_hex"].startswith("#") and len(res["rim_color_hex"]) == 7

    # Alfa kanali sifir farkla korunmali
    assert np.array_equal(relighted[:, :, 3], fg_rgba[:, :, 3])
    assert int(np.max(np.abs(relighted[:, :, 3].astype(int) - fg_rgba[:, :, 3].astype(int)))) == 0

    after_lab = _rgb_to_lab_f32(relighted[:, :, :3])
    after_mean_a = float(np.mean(after_lab[:, :, 1][fg_mask]))
    after_mean_b = float(np.mean(after_lab[:, :, 2][fg_mask]))

    before_dist = math.hypot(before_mean_a - target_a, before_mean_b - target_b)
    after_dist = math.hypot(after_mean_a - target_a, after_mean_b - target_b)
    assert after_dist < before_dist
    assert after_mean_b > before_mean_b  # Soguk maviden sicak turuncuya dogru kayma
    assert target_l > 0.0

    # Temas golgesi katmani uretilmis olmali
    shadow = res["shadow_rgba"]
    assert shadow.shape == fg_rgba.shape
    assert int(shadow[:, :, 3].max()) > 0


async def test_t18_ai_relight_preserves_exact_alpha_and_logs(
    db_session_factory,
    monkeypatch,
) -> None:
    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)

    # Sentetik AI yaniti: farkli boyutta (64x64) altin-sicak tonlu gorsel dondurur
    ai_output = np.full((64, 64, 4), [245, 190, 120, 255], dtype=np.uint8)
    ai_b64 = _encode_png_b64(ai_output)
    captured_requests: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append({"url": str(request.url)})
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
        transport=httpx.MockTransport(handler),
        log_repo=log_repo,
    )

    bg_rgb = np.full((48, 48, 3), [250, 175, 95], dtype=np.uint8)
    fg_rgba = np.zeros((48, 48, 4), dtype=np.uint8)
    fg_rgba[10:38, 10:38] = [80, 110, 190, 140]
    fg_rgba[14:34, 14:34] = [70, 100, 200, 255]

    result = await run_ai_relight(
        proxy_client=proxy,
        foreground_rgba=fg_rgba,
        background_rgb=bg_rgb,
        prompt_hint="golden sunset rim light",
        log_repo=log_repo,
    )

    relighted = result["relighted_rgba"]
    assert result["model_used"] == "gemini-3.1-flash-image"
    assert relighted.shape == fg_rgba.shape
    assert relighted.dtype == np.uint8
    assert len(captured_requests) == 1
    assert "gemini-3.1-flash-image:generateContent" in captured_requests[0]["url"]

    # Orijinal alfa silueti birebir korunmali, saydam arka plan sifir kalmali
    assert np.array_equal(relighted[:, :, 3], fg_rgba[:, :, 3])
    assert np.all(relighted[fg_rgba[:, :, 3] == 0] == 0)

    # Ice bolge AI ciktisindan sicak renkleri almis olmali
    center_px = relighted[24, 24]
    assert int(center_px[0]) > 200
    assert int(center_px[3]) == 255

    # Gozlemlenebilirlik tablolari (AIRequestLog, SystemLog) yazilmis olmali
    async with db_session_factory() as session:
        ai_logs = (await session.execute(select(AIRequestLog))).scalars().all()
        sys_logs = (await session.execute(select(SystemLog))).scalars().all()

    assert any(a.model_name == "gemini-3.1-flash-image" and a.success for a in ai_logs)
    assert any(s.event_code == "AI_RELIGHT_COMPLETED" for s in sys_logs)
