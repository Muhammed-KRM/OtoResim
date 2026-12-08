"""OtoResim /api/design-theory/* Tasarim Teorisi, 60-30-10 Palet ve Cok Katmanli Logo Uclari."""

from __future__ import annotations

from typing import Any

from api.agent.design_theory import (
    ColorScheme,
    compute_60_30_10_palette,
    generate_multilayer_logo,
    get_design_theory_catalog,
)
from api.core.observability import get_correlation_id
from api.db.log_repository import LogRepository
from api.providers.antigravity_proxy import AntigravityProxyClient
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter(prefix="/api/design-theory", tags=["design-theory"])


def get_log_repository() -> LogRepository:
    """LogRepository bagimliligi (testlerde override edilebilir)."""
    return LogRepository()


def get_proxy_client(
    log_repo: LogRepository = Depends(get_log_repository),
) -> AntigravityProxyClient:
    """AntigravityProxyClient bagimliligi (testlerde override edilebilir)."""
    return AntigravityProxyClient(log_repo=log_repo)


class PaletteRequest(BaseModel):
    """60-30-10 renk uyumu paleti hesaplama istegi semasi."""

    model_config = ConfigDict(populate_by_name=True)

    primaryHex: str = Field(..., min_length=3, max_length=16)
    scheme: ColorScheme = "complementary"
    backgroundHex: str | None = Field(default=None, max_length=16)


class GenerateLogoRequest(BaseModel):
    """4 katmanli duzenlenebilir vektor logo uretme istegi semasi."""

    model_config = ConfigDict(populate_by_name=True)

    brandName: str = Field(..., min_length=1, max_length=120)
    style: str = Field(default="minimalist_geometric", min_length=1, max_length=64)
    palette: dict[str, Any] | None = None
    primaryHex: str = Field(default="#2563EB", min_length=3, max_length=16)
    scheme: ColorScheme = "complementary"
    backgroundHex: str | None = Field(default=None, max_length=16)
    frameStyle: str = Field(default="circle", min_length=1, max_length=32)
    lineStyle: str = Field(default="clean", min_length=1, max_length=32)
    useAi: bool = True


@router.get("/catalog")
async def get_catalog_endpoint(
    topic: str | None = Query(default=None, max_length=100),
) -> dict[str, Any]:
    """Turkce tasarim teorisi kurallarini ve coklu secim destekli stil kartlarini dondurur."""
    catalog = get_design_theory_catalog(topic=topic)
    catalog["correlationId"] = get_correlation_id()
    return catalog


@router.post("/palette")
async def compute_palette_endpoint(payload: PaletteRequest) -> dict[str, Any]:
    """HSL renk cemberi ve WCAG 2.1 kontrast oranlariyla 60-30-10 palet uretir."""
    result = compute_60_30_10_palette(
        primary_hex=payload.primaryHex,
        scheme=payload.scheme,
        background_hex=payload.backgroundHex,
    )
    result["correlationId"] = get_correlation_id()
    return result


@router.post("/generate-logo")
async def generate_logo_endpoint(
    payload: GenerateLogoRequest,
    proxy_client: AntigravityProxyClient = Depends(get_proxy_client),
) -> dict[str, Any]:
    """4 ayri duzenlenebilir SVG vektor katmani (outer_frame, main_symbol, effect_glow,

    typography) uretir.
    """
    effective_palette = payload.palette or compute_60_30_10_palette(
        primary_hex=payload.primaryHex,
        scheme=payload.scheme,
        background_hex=payload.backgroundHex,
    )
    return await generate_multilayer_logo(
        brand_name=payload.brandName,
        style=payload.style,
        palette=effective_palette,
        frame_style=payload.frameStyle,
        line_style=payload.lineStyle,
        proxy_client=proxy_client if payload.useAi else None,
    )
