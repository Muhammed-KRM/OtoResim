"""OtoResim Faz 5 testleri: T24 Tasarim Teorisi, 60-30-10 Renk Matematigi ve 4 Katmanli Logo."""

import json
import xml.etree.ElementTree as ET
from typing import Any

import httpx
import pytest
from api.agent.design_theory import (
    compute_60_30_10_palette,
    generate_multilayer_logo,
    get_design_theory_catalog,
    hex_to_hsl,
    wcag_contrast,
)
from api.core.exceptions import ValidationError
from api.db.log_repository import LogRepository
from api.db.models import FunctionTraceLog
from api.main import create_app
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.routers.design_theory_router import get_log_repository, get_proxy_client
from api.routers.design_theory_router import router as design_theory_router
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select


def _build_test_app(
    db_session_factory,
    proxy_client: AntigravityProxyClient,
    monkeypatch,
):
    app = create_app()
    if not any(
        getattr(route, "path", None) == "/api/design-theory/catalog" for route in app.routes
    ):
        app.include_router(design_theory_router)

    log_repo = LogRepository(session_factory=db_session_factory)
    app.dependency_overrides[get_log_repository] = lambda: log_repo
    app.dependency_overrides[get_proxy_client] = lambda: proxy_client
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    return app, log_repo


def _hue_diff_deg(a: float, b: float) -> float:
    diff = abs((a - b) % 360.0)
    return min(diff, 360.0 - diff)


def test_t24_60_30_10_ratios_and_hsl_angles() -> None:
    # Saf kirmizi (#FF0000 -> H = 0 deg) uzerinden tum semalarin aci ve oran dogrulamasi
    comp = compute_60_30_10_palette("#FF0000", scheme="complementary")
    assert comp["primary"]["ratio"] == pytest.approx(0.60)
    assert comp["secondary"]["ratio"] == pytest.approx(0.30)
    assert comp["accent"]["ratio"] == pytest.approx(0.10)
    assert comp["ratios"]["total"] == pytest.approx(1.0)
    assert (
        comp["primary"]["ratio"] + comp["secondary"]["ratio"] + comp["accent"]["ratio"]
    ) == pytest.approx(1.0)

    h_primary, _, _ = hex_to_hsl(comp["primary"]["hex"])
    h_accent_comp, _, _ = hex_to_hsl(comp["accent"]["hex"])
    assert _hue_diff_deg(h_accent_comp, (h_primary + 180.0) % 360.0) < 1.0

    analog = compute_60_30_10_palette("#FF0000", scheme="analogous")
    h_sec_ana, _, _ = hex_to_hsl(analog["secondary"]["hex"])
    h_acc_ana, _, _ = hex_to_hsl(analog["accent"]["hex"])
    assert _hue_diff_deg(h_sec_ana, (h_primary + 30.0) % 360.0) < 1.0
    assert _hue_diff_deg(h_acc_ana, (h_primary - 30.0) % 360.0) < 1.0

    triadic = compute_60_30_10_palette("#FF0000", scheme="triadic")
    h_sec_tri, _, _ = hex_to_hsl(triadic["secondary"]["hex"])
    h_acc_tri, _, _ = hex_to_hsl(triadic["accent"]["hex"])
    assert _hue_diff_deg(h_sec_tri, (h_primary + 120.0) % 360.0) < 1.0
    assert _hue_diff_deg(h_acc_tri, (h_primary - 120.0) % 360.0) < 1.0

    split = compute_60_30_10_palette("#FF0000", scheme="split_complementary")
    h_sec_spl, _, _ = hex_to_hsl(split["secondary"]["hex"])
    h_acc_spl, _, _ = hex_to_hsl(split["accent"]["hex"])
    assert _hue_diff_deg(h_sec_spl, (h_primary + 150.0) % 360.0) < 1.0
    assert _hue_diff_deg(h_acc_spl, (h_primary - 150.0) % 360.0) < 1.0

    with pytest.raises(ValidationError):
        compute_60_30_10_palette("NOT_HEX")

    with pytest.raises(ValidationError):
        compute_60_30_10_palette("#2563EB", scheme="invalid_scheme")  # type: ignore[arg-type]


def test_t24_wcag_contrast_math() -> None:
    bw = wcag_contrast("#000000", "#FFFFFF")
    assert bw["ratio"] == pytest.approx(21.0, abs=1e-4)
    assert bw["aaNormal"] is True
    assert bw["aaLarge"] is True
    assert bw["aaaNormal"] is True
    assert bw["aaaLarge"] is True

    wb = wcag_contrast("#FFFFFF", "#000000")
    assert wb["ratio"] == pytest.approx(21.0, abs=1e-4)

    same = wcag_contrast("#336699", "#336699")
    assert same["ratio"] == pytest.approx(1.0, abs=1e-4)
    assert same["aaNormal"] is False
    assert same["aaLarge"] is False
    assert same["aaaNormal"] is False

    mid = wcag_contrast("#767676", "#FFFFFF")
    assert mid["ratio"] >= 4.5
    assert mid["aaNormal"] is True
    assert mid["aaaNormal"] is False


def test_design_theory_catalog_and_filtering() -> None:
    full = get_design_theory_catalog()
    rule_titles = [r["title"] for r in full["rules"]]
    assert any("60-30-10" in t for t in rule_titles)
    assert any("Altın Oran" in t for t in rule_titles)
    assert any("Gestalt" in t for t in rule_titles)
    assert any("Negatif Alan" in t for t in rule_titles)
    assert any("WCAG" in t for t in rule_titles)
    assert len(full["typographyPairings"]) >= 3

    cards = full["sampleCards"]
    card_titles = {c["title"] for c in cards}
    assert {
        "Minimalist Geometrik",
        "Monogram",
        "Emblem",
        "Maskot",
        "Line Art",
        "Bauhaus",
    }.issubset(card_titles)
    for card in cards:
        assert card["colorRule"]
        assert card["frameStyle"]
        assert card["lineStyle"]

    wcag_filtered = get_design_theory_catalog(topic="wcag")
    assert len(wcag_filtered["rules"]) == 1
    assert wcag_filtered["rules"][0]["id"] == "color-wcag-contrast"

    # Turkce karakter normallestirmesi: "altin" -> "Altın Oran 1:1.618 Grid"
    golden_filtered = get_design_theory_catalog(topic="altin")
    assert any(r["id"] == "comp-golden-ratio" for r in golden_filtered["rules"])

    bauhaus_filtered = get_design_theory_catalog(topic="bauhaus")
    assert any(c["styleId"] == "bauhaus" for c in bauhaus_filtered["sampleCards"])


async def test_generate_multilayer_logo_mocked_expert_and_sanitization(
    db_session_factory,
    monkeypatch,
) -> None:
    captured_models: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        captured_models.append(body.get("model", ""))
        ai_json = {
            "defs": (
                '<defs><radialGradient id="ai-glow"><stop offset="0%" stop-color="#F59E0B"/>'
                "</radialGradient><script>alert('xss')</script></defs>"
            ),
            "outer_frame": (
                '<g id="layer-outer_frame" onload="evil()">'
                '<circle cx="256" cy="224" r="180" fill="none" stroke="#1E3A8A" stroke-width="8"/>'
                "<script>window.pwn=1</script></g>"
            ),
            "main_symbol": (
                '<g id="layer-main_symbol">'
                '<path d="M180 280 L256 140 L332 280 Z" fill="#2563EB" onclick="steal()"/>'
                "<foreignObject><body>bad</body></foreignObject></g>"
            ),
            "effect_glow": (
                '<g id="layer-effect_glow">'
                '<circle cx="256" cy="224" r="190" fill="url(#ai-glow)" fill-opacity="0.3"/>'
                "</g>"
            ),
            "typography": (
                '<g id="layer-typography">'
                '<text x="256" y="450" text-anchor="middle" fill="#FFFFFF">NOVA</text></g>'
            ),
            "rationale": "EXPERT modeli tarafindan uretilen 60-30-10 logo.",
        }
        return httpx.Response(
            200,
            json={
                "model": body.get("model"),
                "choices": [{"message": {"role": "assistant", "content": json.dumps(ai_json)}}],
            },
        )

    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    proxy = AntigravityProxyClient(
        transport=httpx.MockTransport(handler),
        log_repo=log_repo,
    )
    palette = compute_60_30_10_palette("#2563EB", scheme="complementary")

    result = await generate_multilayer_logo(
        brand_name="Nova Studio",
        style="minimalist_geometric",
        palette=palette,
        frame_style="circle",
        line_style="clean",
        proxy_client=proxy,
    )

    assert captured_models == ["gemini-4-hydrogen-tiered-high"]
    assert result["usedAi"] is True
    assert result["modelUsed"] == "gemini-4-hydrogen-tiered-high"
    assert [layer["id"] for layer in result["layers"]] == [
        "outer_frame",
        "main_symbol",
        "effect_glow",
        "typography",
    ]

    combined = result["combinedSvg"]
    assert 'viewBox="0 0 512 512"' in combined
    assert "<script" not in combined.lower()
    assert "foreignobject" not in combined.lower()
    assert "onload" not in combined.lower()
    assert "onclick" not in combined.lower()
    ET.fromstring(combined)

    for layer in result["layers"]:
        assert "<script" not in layer["svg"].lower()
        assert "foreignobject" not in layer["svg"].lower()
        assert "onload" not in layer["svg"].lower()
        assert "onclick" not in layer["svg"].lower()
        assert 'viewBox="0 0 512 512"' in layer["svg"]
        ET.fromstring(layer["svg"])

    async with db_session_factory() as session:
        traces = (await session.execute(select(FunctionTraceLog))).scalars().all()
        assert any("generate_multilayer_logo" in t.function_name for t in traces)


async def test_generate_multilayer_logo_deterministic_fallback_on_error(
    db_session_factory,
    monkeypatch,
) -> None:
    def failing_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "upstream down"})

    log_repo = LogRepository(session_factory=db_session_factory)
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    proxy = AntigravityProxyClient(
        transport=httpx.MockTransport(failing_handler),
        log_repo=log_repo,
        timeout_sec=5.0,
    )
    palette = compute_60_30_10_palette("#DC2626", scheme="triadic")

    result = await generate_multilayer_logo(
        brand_name="Kuzey & Yildiz",
        style="bauhaus",
        palette=palette,
        frame_style="shield",
        line_style="mono_line",
        proxy_client=proxy,
    )

    assert result["usedAi"] is False
    assert result["modelUsed"] == "deterministic-svg-engine"
    assert [layer["id"] for layer in result["layers"]] == [
        "outer_frame",
        "main_symbol",
        "effect_glow",
        "typography",
    ]
    ET.fromstring(result["combinedSvg"])
    assert "KUZEY" in result["layers"][3]["svg"]


async def test_design_theory_router_endpoints(db_session_factory, monkeypatch) -> None:
    def ok_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        ai_json: dict[str, Any] = {
            "outer_frame": (
                '<g id="layer-outer_frame">'
                '<rect x="80" y="60" width="352" height="352" rx="24" '
                'fill="none" stroke="#0F172A" stroke-width="10"/></g>'
            ),
            "main_symbol": (
                '<g id="layer-main_symbol"><circle cx="256" cy="224" r="90" fill="#2563EB"/></g>'
            ),
            "effect_glow": (
                '<g id="layer-effect_glow">'
                '<circle cx="256" cy="224" r="150" fill="#F59E0B" fill-opacity="0.2"/></g>'
            ),
            "typography": (
                '<g id="layer-typography">'
                '<text x="256" y="448" text-anchor="middle" fill="#FFFFFF">ORION</text></g>'
            ),
        }
        return httpx.Response(
            200,
            json={
                "model": body.get("model"),
                "choices": [{"message": {"role": "assistant", "content": json.dumps(ai_json)}}],
            },
        )

    proxy = AntigravityProxyClient(transport=httpx.MockTransport(ok_handler))
    app, _ = _build_test_app(db_session_factory, proxy, monkeypatch)

    # 1) Senkron TestClient ile catalog + palette kontrolu
    with TestClient(app) as client:
        cat_resp = client.get("/api/design-theory/catalog")
        assert cat_resp.status_code == 200
        cat_data = cat_resp.json()
        assert len(cat_data["rules"]) >= 5
        assert len(cat_data["sampleCards"]) >= 6
        assert cat_data["correlationId"]

        filtered_resp = client.get("/api/design-theory/catalog", params={"topic": "bauhaus"})
        assert filtered_resp.status_code == 200
        assert any(c["styleId"] == "bauhaus" for c in filtered_resp.json()["sampleCards"])

        pal_resp = client.post(
            "/api/design-theory/palette",
            json={"primaryHex": "#2563EB", "scheme": "triadic", "backgroundHex": "#0B0F19"},
        )
        assert pal_resp.status_code == 200
        pal_data = pal_resp.json()
        assert pal_data["primary"]["ratio"] == pytest.approx(0.60)
        assert pal_data["secondary"]["ratio"] == pytest.approx(0.30)
        assert pal_data["accent"]["ratio"] == pytest.approx(0.10)
        assert pal_data["ratios"]["total"] == pytest.approx(1.0)
        assert "primaryOnBackground" in pal_data["wcag"]

    # 2) AsyncClient ile generate-logo (AI + deterministik mod)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as aclient:
        ai_logo_resp = await aclient.post(
            "/api/design-theory/generate-logo",
            json={
                "brandName": "Orion AI",
                "style": "monogram",
                "primaryHex": "#2563EB",
                "scheme": "complementary",
                "frameStyle": "square",
                "lineStyle": "bold",
                "useAi": True,
            },
        )
        assert ai_logo_resp.status_code == 200
        ai_logo = ai_logo_resp.json()
        assert ai_logo["usedAi"] is True
        assert len(ai_logo["layers"]) == 4

        det_logo_resp = await aclient.post(
            "/api/design-theory/generate-logo",
            json={
                "brandName": "Vega",
                "style": "line_art",
                "primaryHex": "#0D9488",
                "scheme": "analogous",
                "frameStyle": "hexagon",
                "lineStyle": "mono_line",
                "useAi": False,
            },
        )
        assert det_logo_resp.status_code == 200
        det_logo = det_logo_resp.json()
        assert det_logo["usedAi"] is False
        assert det_logo["modelUsed"] == "deterministic-svg-engine"
        assert [layer["id"] for layer in det_logo["layers"]] == [
            "outer_frame",
            "main_symbol",
            "effect_glow",
            "typography",
        ]
