"""OtoResim /api/vision/* goruntu isleme, eskiz, isiklandirma ve katman ayristirma uclari."""

from __future__ import annotations

import base64
import binascii
import io
from typing import TYPE_CHECKING, Any, Literal

import numpy as np
from api.config import get_settings
from api.core.exceptions import ValidationError
from api.core.observability import get_correlation_id
from api.db.log_repository import LogRepository
from api.providers.antigravity_proxy import AntigravityProxyClient
from fastapi import APIRouter, Depends
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field

if TYPE_CHECKING:
    from api.vision.layer_decomposer import LayerDecomposer

router = APIRouter(prefix="/api/vision", tags=["vision"])


def get_log_repository() -> LogRepository:
    """LogRepository bagimliligi (testlerde override edilebilir)."""
    return LogRepository()


def get_proxy_client(
    log_repo: LogRepository = Depends(get_log_repository),
) -> AntigravityProxyClient:
    """AntigravityProxyClient bagimliligi (testlerde override edilebilir)."""
    return AntigravityProxyClient(log_repo=log_repo)


def get_layer_decomposer(
    proxy_client: AntigravityProxyClient = Depends(get_proxy_client),
    log_repo: LogRepository = Depends(get_log_repository),
) -> LayerDecomposer:
    """LayerDecomposer bagimliligi (lazy import ile yuklenir)."""
    from api.vision.layer_decomposer import LayerDecomposer

    return LayerDecomposer(proxy_client=proxy_client, log_repo=log_repo)


class SketchToLayersRequest(BaseModel):
    """Renkli eskizden katman cikarma istegi semasi."""

    projectId: str = Field(..., min_length=1, max_length=128)
    sketchPngB64: str = Field(..., min_length=1)
    backgroundPngB64: str | None = None
    legend: list[dict[str, Any]] = Field(default_factory=list)


class SketchToLayersResponse(BaseModel):
    """Renkli eskizden katman cikarma yanit semasi."""

    layers: list[dict[str, Any]]
    lightAngleDeg: float | None = None
    correlationId: str


class RelightRequest(BaseModel):
    """Canli (CIE-LAB) veya AI (2 gorsel) isik uyumu istegi semasi."""

    projectId: str = Field(..., min_length=1, max_length=128)
    foregroundPngB64: str = Field(..., min_length=1)
    backgroundPngB64: str = Field(..., min_length=1)
    mode: Literal["live", "ai"] = "live"
    bbox: list[int] | tuple[int, int, int, int] | None = None
    lightAngleDeg: float = 45.0
    strength: float = Field(default=0.65, ge=0.0, le=1.0)
    promptHint: str = ""


class RelightResponse(BaseModel):
    """Isik uyumu yanit semasi."""

    relightedPngB64: str
    rimColorHex: str
    mode: Literal["live", "ai"]
    correlationId: str


class DecomposeRequest(BaseModel):
    """Extract-Erase-Complete akilli katman ayristirma istegi semasi."""

    projectId: str = Field(..., min_length=1, max_length=128)
    imagePngB64: str = Field(..., min_length=1)
    selectedItems: list[dict[str, Any] | str] | None = None


class DecomposeResponse(BaseModel):
    """Akilli katman ayristirma yanit semasi."""

    layers: list[dict[str, Any]]
    backgroundPngB64: str
    correlationId: str


def _decode_b64_image(b64_str: str, *, mode: Literal["RGBA", "RGB"] = "RGBA") -> np.ndarray:
    """Base64/data-URI PNG verisini guvenli sekilde numpy goruntusune cozer."""
    raw = b64_str.strip()
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1]

    try:
        img_bytes = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValidationError(
            "Gecersiz base64 gorsel verisi.",
            recovery_action="Gecerli bir PNG base64 metni gonderin.",
        ) from exc

    max_bytes = get_settings().max_upload_bytes
    if len(img_bytes) > max_bytes:
        raise ValidationError(
            f"Gorsel boyutu izin verilen ust siniri ({max_bytes} bayt) asiyor.",
            recovery_action="Daha kucuk cozunurlukte PNG gonderin.",
        )

    try:
        with Image.open(io.BytesIO(img_bytes)) as img:
            return np.array(img.convert(mode), dtype=np.uint8)
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ValidationError(
            "Gorsel dosyasi okunamadi veya bozuk.",
            recovery_action="Gecerli bir PNG/JPEG/WebP gorseli saglayin.",
        ) from exc


def _encode_rgba_b64(rgba: np.ndarray) -> str:
    """RGBA numpy dizisini kayipsiz PNG base64 metnine kodlar."""
    buf = io.BytesIO()
    Image.fromarray(rgba.astype(np.uint8), mode="RGBA").save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _hex_to_rgb(color_hex: str) -> tuple[int, int, int]:
    cleaned = color_hex.strip().lstrip("#")
    if len(cleaned) != 6:
        return (255, 255, 255)
    try:
        return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))
    except ValueError:
        return (255, 255, 255)


def _median_rim_hex(
    background_rgb: np.ndarray,
    bbox: tuple[int, int, int, int] | None,
) -> str:
    region = background_rgb
    if bbox is not None:
        bx, by, bw, bh = bbox
        img_h, img_w = background_rgb.shape[:2]
        x1 = max(0, min(img_w, bx))
        y1 = max(0, min(img_h, by))
        x2 = max(x1, min(img_w, bx + bw))
        y2 = max(y1, min(img_h, by + bh))
        if x2 > x1 and y2 > y1:
            region = background_rgb[y1:y2, x1:x2]
    med = np.median(region.reshape(-1, 3), axis=0)
    r, g, b = (int(np.clip(round(float(c)), 0, 255)) for c in med)
    return f"#{r:02X}{g:02X}{b:02X}"


@router.post("/sketch-to-layers", response_model=SketchToLayersResponse)
async def sketch_to_layers(
    payload: SketchToLayersRequest,
) -> SketchToLayersResponse:
    """Renkli eskiz cizgilerini ayristirip katman listesi ve isik acisini dondurur."""
    from api.vision.color_sketch_parser import parse_sketch_and_lighting
    from api.vision.deterministic_relight import apply_deterministic_relight

    sketch_rgba = _decode_b64_image(payload.sketchPngB64, mode="RGBA")
    background_rgb = (
        _decode_b64_image(payload.backgroundPngB64, mode="RGB")
        if payload.backgroundPngB64
        else None
    )

    parsed = parse_sketch_and_lighting(sketch_rgba, payload.legend)
    objects = parsed.get("objects", [])
    light_angle_deg = parsed.get("light_angle_deg")

    layers: list[dict[str, Any]] = []
    img_h, img_w = sketch_rgba.shape[:2]
    for idx, region in enumerate(objects):
        raw_bbox = region.get("bbox", (0, 0, img_w, img_h))
        bx, by, bw, bh = (int(raw_bbox[0]), int(raw_bbox[1]), int(raw_bbox[2]), int(raw_bbox[3]))
        if bw <= 0 or bh <= 0:
            continue

        mask = region.get("mask")
        color_hex = str(region.get("color_hex") or "#FFFFFF")
        layer_rgba = np.zeros((bh, bw, 4), dtype=np.uint8)
        if isinstance(mask, np.ndarray) and mask.shape[:2] == (img_h, img_w):
            sub_mask = mask[by : by + bh, bx : bx + bw] > 0
            src_crop = sketch_rgba[by : by + bh, bx : bx + bw]
            has_src_alpha = src_crop[sub_mask, 3] > 0
            layer_rgba[sub_mask, :3] = src_crop[sub_mask, :3]
            if not np.all(has_src_alpha):
                r, g, b = _hex_to_rgb(color_hex)
                fill_mask = sub_mask & (src_crop[:, :, 3] == 0)
                layer_rgba[fill_mask, :3] = [r, g, b]
            layer_rgba[sub_mask, 3] = np.where(has_src_alpha, src_crop[sub_mask, 3], 255).astype(
                np.uint8
            )
        else:
            r, g, b = _hex_to_rgb(color_hex)
            layer_rgba[:, :] = [r, g, b, 255]

        if background_rgb is not None:
            relighted = apply_deterministic_relight(
                layer_rgba,
                background_rgb,
                bbox=(bx, by, bw, bh),
                light_angle_deg=float(light_angle_deg) if light_angle_deg is not None else 45.0,
            )
            layer_rgba = relighted["relighted_rgba"]

        layers.append(
            {
                "id": f"sketch_layer_{idx + 1}",
                "type": str(region.get("semantic_role") or "object"),
                "label": str(region.get("label") or f"object_{idx + 1}"),
                "colorHex": color_hex,
                "bbox": [bx, by, bw, bh],
                "areaPx": int(region.get("area_px") or (bw * bh)),
                "rgbaB64": _encode_rgba_b64(layer_rgba),
            }
        )

    return SketchToLayersResponse(
        layers=layers,
        lightAngleDeg=float(light_angle_deg) if light_angle_deg is not None else None,
        correlationId=get_correlation_id(),
    )


@router.post("/relight", response_model=RelightResponse)
async def relight_layer(
    payload: RelightRequest,
    proxy_client: AntigravityProxyClient = Depends(get_proxy_client),
    log_repo: LogRepository = Depends(get_log_repository),
) -> RelightResponse:
    """On plan katmanini canli (CIE-LAB) veya 2 gorselli AI isik uyumuyla yeniden aydinlatir."""
    foreground_rgba = _decode_b64_image(payload.foregroundPngB64, mode="RGBA")
    background_rgb = _decode_b64_image(payload.backgroundPngB64, mode="RGB")

    bbox_tuple: tuple[int, int, int, int] | None = None
    if payload.bbox is not None:
        if len(payload.bbox) != 4:
            raise ValidationError("bbox 4 tam sayi [x, y, w, h] icermelidir.")
        bbox_tuple = (
            int(payload.bbox[0]),
            int(payload.bbox[1]),
            int(payload.bbox[2]),
            int(payload.bbox[3]),
        )
        if bbox_tuple[2] <= 0 or bbox_tuple[3] <= 0:
            raise ValidationError("bbox genislik ve yuksekligi sifirdan buyuk olmalidir.")

    if payload.mode == "live":
        from api.vision.deterministic_relight import apply_deterministic_relight

        res = apply_deterministic_relight(
            foreground_rgba,
            background_rgb,
            bbox=bbox_tuple,
            light_angle_deg=payload.lightAngleDeg,
            strength=payload.strength,
        )
        relighted_b64 = _encode_rgba_b64(res["relighted_rgba"])
        rim_color_hex = str(res.get("rim_color_hex") or "#FFFFFF")
    else:
        from api.vision.ai_relight import run_ai_relight

        res = await run_ai_relight(
            proxy_client,
            foreground_rgba,
            background_rgb,
            prompt_hint=payload.promptHint,
            log_repo=log_repo,
        )
        relighted_b64 = _encode_rgba_b64(res["relighted_rgba"])
        rim_color_hex = _median_rim_hex(background_rgb, bbox_tuple)

    return RelightResponse(
        relightedPngB64=relighted_b64,
        rimColorHex=rim_color_hex,
        mode=payload.mode,
        correlationId=get_correlation_id(),
    )


@router.post("/decompose", response_model=DecomposeResponse)
async def decompose_image_endpoint(
    payload: DecomposeRequest,
    decomposer: LayerDecomposer = Depends(get_layer_decomposer),
) -> DecomposeResponse:
    """Extract-Erase-Complete ile goruntuyu katmanlara ayristirir."""
    image_rgba = _decode_b64_image(payload.imagePngB64, mode="RGBA")
    result = await decomposer.decompose_image(
        image_rgba,
        selected_items=payload.selectedItems,
    )
    return DecomposeResponse(
        layers=result["layers"],
        backgroundPngB64=result["background_rgba_b64"],
        correlationId=get_correlation_id(),
    )
