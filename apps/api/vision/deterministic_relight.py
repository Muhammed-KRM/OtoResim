"""CIE-LAB renk sicakligi uyumu, rim highlight ve temas golgesi uretimi (T17)."""

from __future__ import annotations

import math
from typing import Any

import cv2
import numpy as np


def _validate_inputs(foreground_rgba: np.ndarray, background_rgb: np.ndarray) -> np.ndarray:
    """On plan RGBA ve arka plan RGB/RGBA dizilerini dogrular."""
    if not isinstance(foreground_rgba, np.ndarray):
        raise ValueError("foreground_rgba bir numpy.ndarray olmalidir.")
    if foreground_rgba.ndim != 3 or foreground_rgba.shape[2] != 4:
        raise ValueError(
            f"foreground_rgba H x W x 4 boyutunda olmalidir, gelen: {foreground_rgba.shape}"
        )
    if foreground_rgba.shape[0] <= 0 or foreground_rgba.shape[1] <= 0:
        raise ValueError("foreground_rgba boyutlari sifirdan buyuk olmalidir.")
    if foreground_rgba.dtype != np.uint8:
        raise ValueError(f"foreground_rgba uint8 tipinde olmalidir, gelen: {foreground_rgba.dtype}")

    if not isinstance(background_rgb, np.ndarray):
        raise ValueError("background_rgb bir numpy.ndarray olmalidir.")
    if background_rgb.ndim != 3 or background_rgb.shape[2] not in (3, 4):
        raise ValueError(
            f"background_rgb H x W x 3 veya 4 boyutunda olmalidir, gelen: {background_rgb.shape}"
        )
    if background_rgb.shape[0] <= 0 or background_rgb.shape[1] <= 0:
        raise ValueError("background_rgb boyutlari sifirdan buyuk olmalidir.")
    if background_rgb.dtype != np.uint8:
        raise ValueError(f"background_rgb uint8 tipinde olmalidir, gelen: {background_rgb.dtype}")

    return background_rgb[:, :, :3]


def _extract_background_roi(
    bg_rgb: np.ndarray,
    bbox: tuple[int, int, int, int] | None,
) -> np.ndarray:
    """Arka plan goruntusunden bbox bolgesini sinirlara kelepceleyerek cikarir."""
    bg_h, bg_w = bg_rgb.shape[:2]
    if bbox is None:
        return bg_rgb

    x, y, w, h = bbox
    x0 = max(0, min(int(x), bg_w - 1))
    y0 = max(0, min(int(y), bg_h - 1))
    x1 = max(x0 + 1, min(int(x + max(1, w)), bg_w))
    y1 = max(y0 + 1, min(int(y + max(1, h)), bg_h))
    roi = bg_rgb[y0:y1, x0:x1]
    return roi if roi.size > 0 else bg_rgb


def _lab_to_rgb_u8(l_val: float, a_val: float, b_val: float) -> tuple[int, int, int]:
    """Tek bir CIE-LAB rengini uint8 RGB uclusune cevirir."""
    lab_px = np.array([[[l_val, a_val, b_val]]], dtype=np.float32)
    rgb_px = np.clip(cv2.cvtColor(lab_px, cv2.COLOR_LAB2RGB), 0.0, 1.0)
    rgb_u8 = np.round(rgb_px[0, 0] * 255.0).astype(np.uint8)
    return int(rgb_u8[0]), int(rgb_u8[1]), int(rgb_u8[2])


def _build_contact_shadow(
    alpha: np.ndarray,
    light_angle_deg: float,
    shadow_opacity: float,
) -> np.ndarray:
    """Isik acisina gore yonlendirilmis Multiply temas golgesi katmani uretir."""
    h, w = alpha.shape
    shadow_rgba = np.zeros((h, w, 4), dtype=np.uint8)
    if shadow_opacity <= 0.0 or not np.any(alpha > 0):
        return shadow_rgba

    rad = math.radians(light_angle_deg)
    shift_x = float(math.cos(rad) * max(4.0, min(w, h) * 0.04))
    shift_y = float(math.sin(rad) * max(4.0, min(w, h) * 0.04))

    affine = np.array([[1.0, 0.0, shift_x], [0.0, 1.0, shift_y]], dtype=np.float32)
    shifted_alpha = cv2.warpAffine(
        alpha.astype(np.float32),
        affine,
        (w, h),
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=0.0,
    )
    blurred_alpha = cv2.GaussianBlur(shifted_alpha, (15, 15), 0.0)
    shadow_alpha = np.clip(np.round(blurred_alpha * shadow_opacity), 0, 255).astype(np.uint8)

    shadow_rgba[:, :, 0] = 10
    shadow_rgba[:, :, 1] = 12
    shadow_rgba[:, :, 2] = 18
    shadow_rgba[:, :, 3] = shadow_alpha
    return shadow_rgba


def apply_deterministic_relight(
    foreground_rgba: np.ndarray,
    background_rgb: np.ndarray,
    bbox: tuple[int, int, int, int] | None = None,
    light_angle_deg: float = 45.0,
    strength: float = 0.65,
    rim_intensity: float = 0.35,
    shadow_opacity: float = 0.4,
) -> dict[str, Any]:
    """On plani arka planin medyan CIE-LAB isik sicakligina gore deterministik isiklandirir."""
    bg_rgb = _validate_inputs(foreground_rgba, background_rgb)
    strength_c = float(np.clip(strength, 0.0, 1.0))
    rim_c = float(np.clip(rim_intensity, 0.0, 1.0))
    shadow_c = float(np.clip(shadow_opacity, 0.0, 1.0))

    bg_roi = _extract_background_roi(bg_rgb, bbox)
    bg_lab = cv2.cvtColor(bg_roi.astype(np.float32) / 255.0, cv2.COLOR_RGB2LAB)
    target_l = float(np.median(bg_lab[:, :, 0]))
    target_a = float(np.median(bg_lab[:, :, 1]))
    target_b = float(np.median(bg_lab[:, :, 2]))
    target_lab = (target_l, target_a, target_b)

    rim_l = float(np.clip(max(78.0, target_l + 22.0), 0.0, 98.0))
    rim_r, rim_g, rim_b = _lab_to_rgb_u8(rim_l, target_a * 0.65, target_b * 0.65)
    rim_color_hex = f"#{rim_r:02X}{rim_g:02X}{rim_b:02X}"

    orig_alpha = foreground_rgba[:, :, 3]
    fg_mask = orig_alpha > 0
    out_rgba = foreground_rgba.copy()

    if np.any(fg_mask):
        fg_rgb_f32 = foreground_rgba[:, :, :3].astype(np.float32) / 255.0
        fg_lab = cv2.cvtColor(fg_rgb_f32, cv2.COLOR_RGB2LAB)

        mean_fg_l = float(np.mean(fg_lab[:, :, 0][fg_mask]))
        mean_fg_a = float(np.mean(fg_lab[:, :, 1][fg_mask]))
        mean_fg_b = float(np.mean(fg_lab[:, :, 2][fg_mask]))

        # Renk sicakligini (a*, b*) ve parlaklik dengesini (L*) hedef CIE-LAB'a kaydir
        fg_lab[:, :, 0][fg_mask] = np.clip(
            fg_lab[:, :, 0][fg_mask] + strength_c * 0.25 * (target_l - mean_fg_l),
            0.0,
            100.0,
        )
        fg_lab[:, :, 1][fg_mask] = np.clip(
            fg_lab[:, :, 1][fg_mask] + strength_c * (target_a - mean_fg_a),
            -127.0,
            127.0,
        )
        fg_lab[:, :, 2][fg_mask] = np.clip(
            fg_lab[:, :, 2][fg_mask] + strength_c * (target_b - mean_fg_b),
            -127.0,
            127.0,
        )

        shifted_rgb = np.clip(cv2.cvtColor(fg_lab, cv2.COLOR_LAB2RGB), 0.0, 1.0)

        # Yonlu rim highlight: alfa egiminin isik yonuyle hizalandigi dis kenarlar
        if rim_c > 0.0:
            alpha_f = orig_alpha.astype(np.float32) / 255.0
            smooth_alpha = cv2.GaussianBlur(alpha_f, (5, 5), 0.0)
            gx = cv2.Sobel(smooth_alpha, cv2.CV_32F, 1, 0, ksize=3)
            gy = cv2.Sobel(smooth_alpha, cv2.CV_32F, 0, 1, ksize=3)

            rad = math.radians(light_angle_deg)
            directional = gx * math.cos(rad) + gy * math.sin(rad)
            max_dir = float(np.max(directional[fg_mask])) if np.any(fg_mask) else 0.0
            if max_dir > 1e-4:
                rim_weight = np.clip(directional / max_dir, 0.0, 1.0) * rim_c
                rim_weight[~fg_mask] = 0.0
                rim_rgb_f = np.array(
                    [rim_r / 255.0, rim_g / 255.0, rim_b / 255.0],
                    dtype=np.float32,
                )
                w3 = rim_weight[:, :, None]
                shifted_rgb = shifted_rgb * (1.0 - w3) + rim_rgb_f[None, None, :] * w3

        relighted_u8 = np.clip(np.round(shifted_rgb * 255.0), 0, 255).astype(np.uint8)
        out_rgba[:, :, :3][fg_mask] = relighted_u8[fg_mask]

    # Orijinal alfa kanali piksel-piksel korunur (max_alpha_diff == 0)
    out_rgba[:, :, 3] = orig_alpha.copy()
    shadow_rgba = _build_contact_shadow(orig_alpha, light_angle_deg, shadow_c)

    return {
        "relighted_rgba": out_rgba,
        "rim_color_hex": rim_color_hex,
        "target_lab": target_lab,
        "shadow_rgba": shadow_rgba,
    }
