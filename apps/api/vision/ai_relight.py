"""2 gorsel referansli AI photorealistic relighting boru hatti (T18)."""

from __future__ import annotations

import io
from typing import Any

import cv2
import numpy as np
from PIL import Image

from api.config import get_settings
from api.core.observability import get_correlation_id, trace_call
from api.db.log_repository import LogRepository
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.vision.alpha_refine import decontaminate_and_refine_alpha


def _validate_rgba(arr: np.ndarray, name: str) -> None:
    """RGBA goruntu dizisinin boyut ve veri tipini dogrular."""
    if not isinstance(arr, np.ndarray):
        raise ValueError(f"{name} bir numpy.ndarray olmalidir.")
    if arr.ndim != 3 or arr.shape[2] != 4:
        raise ValueError(f"{name} H x W x 4 boyutunda olmalidir, gelen: {arr.shape}")
    if arr.shape[0] <= 0 or arr.shape[1] <= 0:
        raise ValueError(f"{name} boyutlari sifirdan buyuk olmalidir.")
    if arr.dtype != np.uint8:
        raise ValueError(f"{name} uint8 tipinde olmalidir, gelen: {arr.dtype}")


def _validate_background(arr: np.ndarray) -> np.ndarray:
    """Arka plan goruntusunu dogrular ve RGB'ye indirger."""
    if not isinstance(arr, np.ndarray):
        raise ValueError("background_rgb bir numpy.ndarray olmalidir.")
    if arr.ndim != 3 or arr.shape[2] not in (3, 4):
        raise ValueError(f"background_rgb H x W x 3 veya 4 boyutunda olmalidir, gelen: {arr.shape}")
    if arr.shape[0] <= 0 or arr.shape[1] <= 0:
        raise ValueError("background_rgb boyutlari sifirdan buyuk olmalidir.")
    if arr.dtype != np.uint8:
        raise ValueError(f"background_rgb uint8 tipinde olmalidir, gelen: {arr.dtype}")
    return arr[:, :, :3]


def _encode_png(arr: np.ndarray) -> bytes:
    """RGB veya RGBA numpy dizisini bellek ici PNG baytlarina kodlar."""
    mode = "RGBA" if arr.shape[2] == 4 else "RGB"
    img = Image.fromarray(arr, mode=mode)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _decode_rgba(image_bytes: bytes, target_hw: tuple[int, int]) -> np.ndarray:
    """AI yanit gorselini cozer ve gerekirse hedef (H, W) boyutuna olcekler."""
    with Image.open(io.BytesIO(image_bytes)) as img:
        rgba_img = img.convert("RGBA")
        arr = np.asarray(rgba_img, dtype=np.uint8)

    target_h, target_w = target_hw
    if arr.shape[:2] != (target_h, target_w):
        interp = (
            cv2.INTER_AREA
            if arr.shape[0] > target_h or arr.shape[1] > target_w
            else cv2.INTER_LINEAR
        )
        arr = cv2.resize(arr, (target_w, target_h), interpolation=interp)
    return arr


@trace_call()
async def run_ai_relight(
    proxy_client: AntigravityProxyClient,
    foreground_rgba: np.ndarray,
    background_rgb: np.ndarray,
    prompt_hint: str = "",
    log_repo: LogRepository | None = None,
) -> dict[str, Any]:
    """Arka plan + on plan gorselleriyle AI relight yapar ve orijinal alfa kanalini korur."""
    _validate_rgba(foreground_rgba, "foreground_rgba")
    bg_rgb = _validate_background(background_rgb)

    settings = get_settings()
    target_model = getattr(settings, "model_image", None) or settings.antigravity_image_model

    bg_png = _encode_png(bg_rgb)
    fg_png = _encode_png(foreground_rgba)

    trimmed_hint = prompt_hint.strip()
    hint_clause = f" Additional lighting guidance: {trimmed_hint}." if trimmed_hint else ""
    prompt = (
        "Relight the second image (foreground subject) to match the ambient lighting, "
        "color temperature, shadow direction, and rim highlights of the first image "
        "(background scene). Preserve the exact subject geometry, texture details, and "
        "pose without altering its silhouette."
        f"{hint_clause}"
    )

    result = await proxy_client.generate_image(
        prompt,
        input_images=[(bg_png, "image/png"), (fg_png, "image/png")],
        model=target_model,
    )

    fg_h, fg_w = foreground_rgba.shape[:2]
    decoded_rgba = _decode_rgba(result.image_bytes, (fg_h, fg_w))

    # Orijinal alfa siluetini koruyarak kenar renk sizmasini temizle
    orig_alpha = foreground_rgba[:, :, 3]
    merged = decoded_rgba.copy()
    merged[:, :, 3] = orig_alpha

    refined = decontaminate_and_refine_alpha(merged, edge_radius=1)
    refined[:, :, 3] = orig_alpha.copy()
    refined[orig_alpha == 0, :3] = 0

    model_used = result.model_name or target_model
    if log_repo is not None:
        await log_repo.write_system_log(
            correlation_id=get_correlation_id(),
            event_code="AI_RELIGHT_COMPLETED",
            message=f"2-image AI relight tamamlandi (model={model_used}, size={fg_w}x{fg_h}).",
            source="vision.ai_relight",
            extra={"model_used": model_used, "width": fg_w, "height": fg_h},
        )

    return {
        "relighted_rgba": refined,
        "model_used": model_used,
    }
