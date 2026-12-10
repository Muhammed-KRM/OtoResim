"""OtoResim /api/vision/* goruntu isleme, eskiz, isiklandirma ve katman ayristirma uclari."""

from __future__ import annotations

import base64
import binascii
import io
from typing import TYPE_CHECKING, Any, Literal

import cv2
import httpx
import numpy as np
from api.config import get_settings
from api.core.exceptions import ProviderError, ValidationError
from api.core.observability import get_correlation_id
from api.db.log_repository import LogRepository
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.vision.alpha_refine import decontaminate_and_refine_alpha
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
    useAi: bool = True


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
    qualityReport: dict[str, Any] | None = None


class DetectObjectsRequest(BaseModel):
    """VLM anlamsal obje ve alt-parca tespiti istegi semasi."""

    projectId: str = Field(..., min_length=1, max_length=128)
    imagePngB64: str = Field(..., min_length=1)
    granularity: Literal["standard", "detailed"] = "detailed"


class DetectObjectsResponse(BaseModel):
    """VLM tarafindan tespit edilen obje ve alt-parca haritasi."""

    objects: list[dict[str, Any]]
    modelUsed: str
    sam2Available: bool
    correlationId: str


class RegionInpaintRequest(BaseModel):
    """Q bolge araci icin 1.6x baglamsal AI/deterministik inpaint istegi semasi."""

    projectId: str = Field(..., min_length=1, max_length=128)
    canvasPngB64: str = Field(..., min_length=1)
    regionBox: list[int] = Field(..., min_length=4, max_length=4)
    prompt: str = Field(..., min_length=1, max_length=1000)
    featherPx: int = Field(default=12, ge=0, le=128)
    useAi: bool = True


class RegionInpaintResponse(BaseModel):
    """1.6x baglamsal bolge inpaint yanit semasi."""

    patchedCropPngB64: str
    cropBox: list[int]
    modelUsed: str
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


def decode_image_bytes_to_rgba(image_bytes: bytes) -> np.ndarray | None:
    """Ham gorsel baytlarini H x W x 4 uint8 RGBA dizisine cozer; gecersizse None doner."""
    if not image_bytes:
        return None
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    decoded = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    if decoded is not None and decoded.ndim >= 2:
        if decoded.ndim == 2:
            rgba = cv2.cvtColor(decoded, cv2.COLOR_GRAY2RGBA)
        elif decoded.shape[2] == 3:
            rgba = cv2.cvtColor(decoded, cv2.COLOR_BGR2RGBA)
        else:
            rgba = cv2.cvtColor(decoded, cv2.COLOR_BGRA2RGBA)
    else:
        try:
            with Image.open(io.BytesIO(image_bytes)) as img:
                rgba = np.asarray(img.convert("RGBA"), dtype=np.uint8)
        except (UnidentifiedImageError, OSError, ValueError):
            return None

    if rgba.ndim != 3 or rgba.shape[2] != 4 or rgba.shape[0] < 4 or rgba.shape[1] < 4:
        return None
    return rgba.astype(np.uint8, copy=False)


def cutout_solid_backdrop_and_refine(
    image_bytes: bytes,
    *,
    crop_to_alpha: bool = False,
) -> np.ndarray | None:
    """Duz arka planli AI gorselini kenar-baglantili temizler ve alpha_refine uygular."""
    rgba = decode_image_bytes_to_rgba(image_bytes)
    if rgba is None:
        return None

    img_h, img_w = rgba.shape[:2]
    alpha = rgba[:, :, 3]
    has_existing_alpha = bool(np.any(alpha == 0) and np.any(alpha > 0))

    if has_existing_alpha:
        refined = decontaminate_and_refine_alpha(rgba, edge_radius=2)
    else:
        rgb_f = rgba[:, :, :3].astype(np.float32)
        border_pixels = np.concatenate(
            [rgb_f[0, :, :], rgb_f[-1, :, :], rgb_f[:, 0, :], rgb_f[:, -1, :]],
            axis=0,
        )
        bg_median = np.median(border_pixels, axis=0)
        dist = np.linalg.norm(rgb_f - bg_median, axis=2)

        bg_cand = (dist <= 32.0).astype(np.uint8)
        num_labels, labels_map, stats, _ = cv2.connectedComponentsWithStats(bg_cand, connectivity=8)
        outer_bg = np.zeros((img_h, img_w), dtype=bool)
        for comp_id in range(1, num_labels):
            bx = int(stats[comp_id, cv2.CC_STAT_LEFT])
            by = int(stats[comp_id, cv2.CC_STAT_TOP])
            bw = int(stats[comp_id, cv2.CC_STAT_WIDTH])
            bh = int(stats[comp_id, cv2.CC_STAT_HEIGHT])
            if bx == 0 or by == 0 or (bx + bw) >= img_w or (by + bh) >= img_h:
                outer_bg |= labels_map == comp_id

        if not np.any(~outer_bg):
            outer_bg = dist <= 24.0

        fg_mask = ~outer_bg
        new_alpha = np.where(fg_mask, np.uint8(255), np.uint8(0))
        border_ring = (
            cv2.dilate(outer_bg.astype(np.uint8), np.ones((3, 3), dtype=np.uint8), iterations=1) > 0
        ) & fg_mask
        if np.any(border_ring):
            soft = np.clip((dist[border_ring] - 20.0) / 22.0, 0.15, 0.96)
            new_alpha[border_ring] = np.round(soft * 255.0).astype(np.uint8)

        work_rgba = rgba.copy()
        work_rgba[:, :, 3] = new_alpha
        work_rgba[new_alpha == 0, :3] = 0
        refined = decontaminate_and_refine_alpha(work_rgba, edge_radius=2)

    refined[refined[:, :, 3] == 0, :3] = 0
    if crop_to_alpha and np.any(refined[:, :, 3] > 0):
        ys, xs = np.nonzero(refined[:, :, 3] > 0)
        x1 = max(0, int(xs.min()) - 2)
        y1 = max(0, int(ys.min()) - 2)
        x2 = min(img_w, int(xs.max()) + 3)
        y2 = min(img_h, int(ys.max()) + 3)
        if x2 > x1 and y2 > y1:
            refined = refined[y1:y2, x1:x2].copy()
    return refined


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


def _build_legend_prompt_lookup(
    legend: list[dict[str, Any]],
) -> tuple[dict[str, str], dict[str, str]]:
    by_hex: dict[str, str] = {}
    by_label: dict[str, str] = {}
    for item in legend:
        if not isinstance(item, dict):
            continue
        prompt_val = str(item.get("prompt") or "").strip()
        if not prompt_val:
            continue
        color_hex = str(item.get("colorHex") or item.get("color_hex") or "").strip().upper()
        label_val = str(item.get("label") or "").strip().lower()
        if color_hex:
            by_hex[color_hex] = prompt_val
        if label_val:
            by_label[label_val] = prompt_val
    return by_hex, by_label


def _build_deterministic_sketch_region_rgba(
    sketch_rgba: np.ndarray,
    region: dict[str, Any],
    bx: int,
    by: int,
    bw: int,
    bh: int,
    color_hex: str,
) -> np.ndarray:
    img_h, img_w = sketch_rgba.shape[:2]
    mask = region.get("mask")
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
    return layer_rgba


@router.post("/sketch-to-layers", response_model=SketchToLayersResponse)
async def sketch_to_layers(
    payload: SketchToLayersRequest,
    proxy_client: AntigravityProxyClient = Depends(get_proxy_client),
) -> SketchToLayersResponse:
    """Renkli eskiz cizgilerini ayristirip AI veya deterministik katman listesi dondurur."""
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
    prompt_by_hex, prompt_by_label = _build_legend_prompt_lookup(payload.legend)

    layers: list[dict[str, Any]] = []
    img_h, img_w = sketch_rgba.shape[:2]
    for idx, region in enumerate(objects):
        raw_bbox = region.get("bbox", (0, 0, img_w, img_h))
        bx, by, bw, bh = (int(raw_bbox[0]), int(raw_bbox[1]), int(raw_bbox[2]), int(raw_bbox[3]))
        if bw <= 0 or bh <= 0:
            continue

        color_hex = str(region.get("color_hex") or "#FFFFFF")
        label_str = str(region.get("label") or "").strip()
        semantic_prompt = (
            str(region.get("prompt") or "").strip()
            or prompt_by_hex.get(color_hex.upper(), "")
            or prompt_by_label.get(label_str.lower(), "")
            or label_str
        )

        layer_rgba: np.ndarray | None = None
        model_used = "deterministic-mask"

        if payload.useAi and proxy_client is not None and semantic_prompt:
            gen_prompt = (
                f"Isolated {semantic_prompt} object illustration ONLY, STRICTLY NO TEXT, "
                "NO LETTERS, NO BACKGROUND SCENE, centered on flat solid #0F172A backdrop, "
                f"color palette inspired by {color_hex}, clean studio silhouette."
            )
            try:
                ai_res = await proxy_client.generate_image(gen_prompt)
                refined = cutout_solid_backdrop_and_refine(ai_res.image_bytes, crop_to_alpha=True)
                if refined is not None:
                    interp = (
                        cv2.INTER_AREA
                        if refined.shape[0] > bh or refined.shape[1] > bw
                        else cv2.INTER_LINEAR
                    )
                    layer_rgba = cv2.resize(refined, (bw, bh), interpolation=interp)
                    model_used = ai_res.model_name or "gemini-nano-banana-3"
            except (ProviderError, httpx.HTTPError, ValueError, OSError):
                layer_rgba = None

        if layer_rgba is None:
            layer_rgba = _build_deterministic_sketch_region_rgba(
                sketch_rgba, region, bx, by, bw, bh, color_hex
            )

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
                "label": label_str or f"object_{idx + 1}",
                "colorHex": color_hex,
                "bbox": [bx, by, bw, bh],
                "areaPx": int(region.get("area_px") or (bw * bh)),
                "rgbaB64": _encode_rgba_b64(layer_rgba),
                "modelUsed": model_used,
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


@router.post("/detect-objects", response_model=DetectObjectsResponse)
async def detect_objects_endpoint(
    payload: DetectObjectsRequest,
    proxy_client: AntigravityProxyClient = Depends(get_proxy_client),
) -> DetectObjectsResponse:
    """VLM ile gorseldeki tum objeleri ve ayrilabilir parcalari tespit eder."""
    from api.vision.sam2_segmenter import get_sam2_segmenter
    from api.vision.vlm_object_planner import plan_semantic_objects

    image_rgba = _decode_b64_image(payload.imagePngB64, mode="RGBA")
    plan = await plan_semantic_objects(
        image_rgba,
        proxy_client,
        granularity=payload.granularity,
    )
    objects_out: list[dict[str, Any]] = []
    for obj in plan.get("objects", []):
        objects_out.append(
            {
                "id": obj["id"],
                "label": obj["label"],
                "kind": obj["kind"],
                "shape_hint": obj.get("shape_hint", "organic"),
                "bbox": obj["bbox"],
                "box_2d": obj["box_2d"],
                "positive_points_xy": obj["positive_points_xy"],
                "parent_id": obj.get("parent_id"),
                "z_order": obj["z_order"],
            }
        )

    return DetectObjectsResponse(
        objects=objects_out,
        modelUsed=str(plan.get("modelUsed") or "deterministic-fallback"),
        sam2Available=get_sam2_segmenter(allow_download=False).is_available(),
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
        qualityReport=result.get("quality_report"),
    )


def _deterministic_region_inpaint_crop(
    crop_rgba: np.ndarray,
    local_box: tuple[int, int, int, int],
) -> np.ndarray:
    """Proxy olmadiginda veya hata verdiginde 1.6x crop icinde deterministik inpaint uygular."""
    ch, cw = crop_rgba.shape[:2]
    lx, ly, lw, lh = local_box
    x1 = max(0, min(cw, lx))
    y1 = max(0, min(ch, ly))
    x2 = max(x1, min(cw, lx + lw))
    y2 = max(y1, min(ch, ly + lh))

    out = crop_rgba.copy()
    if x2 > x1 and y2 > y1:
        inpaint_mask = np.zeros((ch, cw), dtype=np.uint8)
        inpaint_mask[y1:y2, x1:x2] = 255
        bgr = cv2.cvtColor(crop_rgba[:, :, :3], cv2.COLOR_RGB2BGR)
        inpainted_bgr = cv2.inpaint(bgr, inpaint_mask, inpaintRadius=3, flags=cv2.INPAINT_TELEA)
        out[:, :, :3] = cv2.cvtColor(inpainted_bgr, cv2.COLOR_BGR2RGB)
    return out


@router.post("/region-inpaint", response_model=RegionInpaintResponse)
async def region_inpaint_endpoint(
    payload: RegionInpaintRequest,
    proxy_client: AntigravityProxyClient = Depends(get_proxy_client),
) -> RegionInpaintResponse:
    """Q bolgesi icin 1.6x baglamsal kirpim, AI/deterministik inpaint ve Gauss feather uygular."""
    from api.vision.crop_stitch import _build_inner_core_feather_mask, compute_context_crop_box

    rx, ry, rw, rh = (int(v) for v in payload.regionBox)
    if rw <= 0 or rh <= 0:
        raise ValidationError("regionBox genislik ve yuksekligi sifirdan buyuk olmalidir.")

    canvas_rgba = _decode_b64_image(payload.canvasPngB64, mode="RGBA")
    canvas_h, canvas_w = canvas_rgba.shape[:2]

    try:
        cx, cy, cw, ch = compute_context_crop_box(
            (rx, ry, rw, rh),
            canvas_width=canvas_w,
            canvas_height=canvas_h,
            scale=1.6,
        )
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc

    crop_rgba = canvas_rgba[cy : cy + ch, cx : cx + cw].copy()
    patched_crop: np.ndarray | None = None
    model_used = "deterministic-region-inpaint"

    if payload.useAi and proxy_client is not None:
        buf = io.BytesIO()
        Image.fromarray(crop_rgba, mode="RGBA").save(buf, format="PNG")
        crop_png_bytes = buf.getvalue()
        local_box_str = f"({max(0, rx - cx)}, {max(0, ry - cy)}, {rw}, {rh})"
        inpaint_prompt = (
            "Seamlessly edit and inpaint ONLY the target region around "
            f"{local_box_str} inside this 1.6x context crop, preserving outer borders, "
            f"lighting, and surrounding textures. Instruction: {payload.prompt.strip()}."
        )
        try:
            ai_res = await proxy_client.generate_image(
                inpaint_prompt,
                input_images=[(crop_png_bytes, "image/png")],
            )
            decoded = decode_image_bytes_to_rgba(ai_res.image_bytes)
            if decoded is not None:
                if decoded.shape[:2] != (ch, cw):
                    interp = (
                        cv2.INTER_AREA
                        if decoded.shape[0] > ch or decoded.shape[1] > cw
                        else cv2.INTER_LINEAR
                    )
                    decoded = cv2.resize(decoded, (cw, ch), interpolation=interp)
                patched_crop = decoded
                model_used = ai_res.model_name or "gemini-nano-banana-3"
        except (ProviderError, httpx.HTTPError, ValueError, OSError):
            patched_crop = None

    if patched_crop is None:
        patched_crop = _deterministic_region_inpaint_crop(crop_rgba, (rx - cx, ry - cy, rw, rh))

    feather_mask = _build_inner_core_feather_mask(ch, cw, feather_px=payload.featherPx)
    patched_crop = patched_crop.copy()
    patched_crop[:, :, 3] = np.clip(
        np.round(patched_crop[:, :, 3].astype(np.float32) * feather_mask),
        0,
        255,
    ).astype(np.uint8)
    patched_crop[patched_crop[:, :, 3] == 0, :3] = 0

    return RegionInpaintResponse(
        patchedCropPngB64=_encode_rgba_b64(patched_crop),
        cropBox=[int(cx), int(cy), int(cw), int(ch)],
        modelUsed=model_used,
        correlationId=get_correlation_id(),
    )
