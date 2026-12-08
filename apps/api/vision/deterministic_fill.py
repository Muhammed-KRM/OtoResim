"""Karmasiklik esikli deterministik arka plan delik doldurma modulu (T19)."""

from __future__ import annotations

import inspect
from collections.abc import Callable
from typing import Any

import cv2
import numpy as np

DEFAULT_COMPLEXITY_THRESHOLD = 0.35


def _normalize_rgb_and_mask(
    image_rgb: np.ndarray,
    mask: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Girdi goruntu ve maskeyi dogrular; (H x W x 3 uint8 RGB, H x W 0/1 uint8 maske) dondurur."""
    if not isinstance(image_rgb, np.ndarray):
        raise ValueError("image_rgb bir numpy.ndarray olmalidir.")
    if image_rgb.ndim != 3 or image_rgb.shape[2] not in (3, 4):
        raise ValueError(
            f"image_rgb H x W x 3 (veya 4) boyutunda olmalidir, gelen: {image_rgb.shape}"
        )
    if image_rgb.shape[0] <= 0 or image_rgb.shape[1] <= 0:
        raise ValueError("image_rgb yukseklik ve genislik sifirdan buyuk olmalidir.")
    if image_rgb.dtype != np.uint8:
        raise ValueError(f"image_rgb uint8 tipinde olmalidir, gelen: {image_rgb.dtype}")

    if not isinstance(mask, np.ndarray):
        raise ValueError("mask bir numpy.ndarray olmalidir.")
    if mask.ndim == 3 and mask.shape[2] == 1:
        mask_2d = mask[:, :, 0]
    elif mask.ndim == 2:
        mask_2d = mask
    else:
        raise ValueError(f"mask H x W veya H x W x 1 olmalidir, gelen: {mask.shape}")

    if mask_2d.shape != image_rgb.shape[:2]:
        raise ValueError(
            f"mask boyutlari goruntuyle eslesmiyor: mask={mask_2d.shape}, img={image_rgb.shape[:2]}"
        )

    rgb = image_rgb[:, :, :3].copy()
    mask_bin = (mask_2d > 0).astype(np.uint8)
    return rgb, mask_bin


def compute_context_crop_box(
    mask: np.ndarray,
    *,
    scale: float = 1.6,
) -> tuple[int, int, int, int] | None:
    """Delik cevresi icin goruntu sinirlarina kirpilmis 1.6x baglam kutusu (x, y, w, h) uretir."""
    ys, xs = np.where(mask > 0)
    if xs.size == 0 or ys.size == 0:
        return None

    img_h, img_w = mask.shape[:2]
    x_min = int(xs.min())
    y_min = int(ys.min())
    bw = int(xs.max()) - x_min + 1
    bh = int(ys.max()) - y_min + 1

    crop_w = min(img_w, max(bw, int(round(bw * scale))))
    crop_h = min(img_h, max(bh, int(round(bh * scale))))

    cx = x_min + bw / 2.0
    cy = y_min + bh / 2.0

    x1 = max(0, int(round(cx - crop_w / 2.0)))
    y1 = max(0, int(round(cy - crop_h / 2.0)))
    x2 = min(img_w, x1 + crop_w)
    y2 = min(img_h, y1 + crop_h)

    x1 = max(0, x2 - crop_w)
    y1 = max(0, y2 - crop_h)
    return (x1, y1, x2 - x1, y2 - y1)


def compute_hole_complexity(
    image_rgb: np.ndarray,
    mask: np.ndarray,
    ring_px: int = 24,
) -> dict[str, float]:
    """Maske cevresindeki 24px genisletilmis halkada kenar yogunlugu ve HSV varyansi olcer."""
    if isinstance(ring_px, bool) or not isinstance(ring_px, int) or ring_px < 0:
        raise ValueError(f"ring_px negatif olmayan tam sayi olmalidir, gelen: {ring_px}")

    rgb, mask_bin = _normalize_rgb_and_mask(image_rgb, mask)
    if not np.any(mask_bin):
        return {"complexity_score": 0.0, "edge_density": 0.0, "hsv_variance": 0.0}

    if ring_px > 0:
        ksize = 2 * ring_px + 1
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
        dilated = cv2.dilate(mask_bin, kernel, iterations=1)
        ring_mask = (dilated > 0) & (mask_bin == 0)
    else:
        ring_mask = mask_bin == 0

    if not np.any(ring_mask):
        ring_mask = mask_bin == 0
    if not np.any(ring_mask):
        return {"complexity_score": 0.0, "edge_density": 0.0, "hsv_variance": 0.0}

    # Renk ve parlaklik kenarlarini yakalamak icin kanal-maksimum Laplacian kullanilir
    lap = cv2.Laplacian(rgb.astype(np.float32), cv2.CV_32F, ksize=3)
    abs_lap = np.max(np.abs(lap), axis=2)
    ring_lap = abs_lap[ring_mask]

    edge_ratio = float(np.mean(ring_lap > 15.0))
    lap_mean_norm = float(np.mean(ring_lap) / 48.0)
    edge_density = float(0.5 * edge_ratio + 0.5 * min(lap_mean_norm, 2.0))

    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    sat = hsv[:, :, 1].astype(np.float32)[ring_mask] / 255.0
    val = hsv[:, :, 2].astype(np.float32)[ring_mask] / 255.0
    hsv_variance = float(np.var(sat) + np.var(val))

    complexity_score = float(0.70 * edge_density + 1.25 * hsv_variance)
    return {
        "complexity_score": complexity_score,
        "edge_density": edge_density,
        "hsv_variance": hsv_variance,
    }


def _invoke_ai_fill(
    ai_fill_fn: Callable[..., np.ndarray],
    crop_rgb: np.ndarray,
    crop_mask: np.ndarray,
    crop_box: tuple[int, int, int, int],
) -> np.ndarray:
    """ai_fill_fn imzasina gore 2 veya 3 argumanla guvenli cagri yapar."""
    try:
        sig = inspect.signature(ai_fill_fn)
        params = list(sig.parameters.values())
        has_var_pos = any(p.kind == inspect.Parameter.VAR_POSITIONAL for p in params)
        positional_count = sum(
            1
            for p in params
            if p.kind
            in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
        )
        if has_var_pos or positional_count >= 3:
            result = ai_fill_fn(crop_rgb, crop_mask, crop_box)
        else:
            result = ai_fill_fn(crop_rgb, crop_mask)
    except (ValueError, TypeError):
        result = ai_fill_fn(crop_rgb, crop_mask, crop_box)

    if not isinstance(result, np.ndarray):
        raise ValueError("ai_fill_fn sonucu numpy.ndarray olmalidir.")

    target_h, target_w = crop_rgb.shape[:2]
    out = result[:, :, :3] if result.ndim == 3 and result.shape[2] >= 3 else result
    if out.ndim != 3 or out.shape[2] != 3:
        raise ValueError(f"ai_fill_fn H x W x 3 dondurmelidir, gelen: {result.shape}")
    if out.shape[:2] != (target_h, target_w):
        out = cv2.resize(out, (target_w, target_h), interpolation=cv2.INTER_LINEAR)
    if out.dtype != np.uint8:
        out = np.clip(np.round(out), 0, 255).astype(np.uint8)
    return out


def _feather_blend_region(
    base_rgb: np.ndarray,
    patch_rgb: np.ndarray,
    mask_bin: np.ndarray,
    *,
    collar_px: int = 3,
    blur_ksize: int = 9,
) -> np.ndarray:
    """Delik ici tam kapsanacak bicimde sinirda Gauss gecisli dikis uygular."""
    if collar_px > 0:
        kernel = cv2.getStructuringElement(
            cv2.MORPH_ELLIPSE, (2 * collar_px + 1, 2 * collar_px + 1)
        )
        expanded = cv2.dilate(mask_bin.astype(np.uint8), kernel, iterations=1)
    else:
        expanded = mask_bin.astype(np.uint8)

    k = blur_ksize if blur_ksize % 2 == 1 else blur_ksize + 1
    alpha = cv2.GaussianBlur(expanded.astype(np.float32), (k, k), 0.0)
    alpha[mask_bin > 0] = 1.0
    alpha = np.clip(alpha, 0.0, 1.0)[:, :, None]

    blended = base_rgb.astype(np.float32) * (1.0 - alpha) + patch_rgb.astype(np.float32) * alpha
    return np.clip(np.round(blended), 0, 255).astype(np.uint8)


def fill_background_hole(
    image_rgb: np.ndarray,
    mask: np.ndarray,
    threshold: float = DEFAULT_COMPLEXITY_THRESHOLD,
    ai_fill_fn: Callable[..., np.ndarray] | None = None,
) -> dict[str, Any]:
    """Arka plan deligini karmasikliga gore $0 OpenCV TELEA veya 1.6x AI crop ile doldurur."""
    rgb, mask_bin = _normalize_rgb_and_mask(image_rgb, mask)
    complexity = compute_hole_complexity(rgb, mask_bin)
    crop_box = compute_context_crop_box(mask_bin, scale=1.6)

    if crop_box is None:
        return {
            "filled_rgb": rgb,
            "method": "opencv",
            "ai_called": False,
            "complexity": complexity,
            "crop_box": None,
        }

    if complexity["complexity_score"] >= threshold and ai_fill_fn is not None:
        x, y, w, h = crop_box
        crop_rgb = rgb[y : y + h, x : x + w].copy()
        crop_mask = (mask_bin[y : y + h, x : x + w] * 255).astype(np.uint8)
        ai_crop = _invoke_ai_fill(ai_fill_fn, crop_rgb, crop_mask, crop_box)

        out_rgb = rgb.copy()
        out_rgb[y : y + h, x : x + w] = _feather_blend_region(
            crop_rgb,
            ai_crop,
            mask_bin[y : y + h, x : x + w],
            collar_px=4,
            blur_ksize=11,
        )
        return {
            "filled_rgb": out_rgb,
            "method": "ai_1_6x",
            "ai_called": True,
            "complexity": complexity,
            "crop_box": crop_box,
        }

    inpaint_mask = (mask_bin * 255).astype(np.uint8)
    inpainted = cv2.inpaint(rgb, inpaint_mask, inpaintRadius=5, flags=cv2.INPAINT_TELEA)
    out_rgb = _feather_blend_region(rgb, inpainted, mask_bin, collar_px=2, blur_ksize=5)
    return {
        "filled_rgb": out_rgb,
        "method": "opencv",
        "ai_called": False,
        "complexity": complexity,
        "crop_box": crop_box,
    }
