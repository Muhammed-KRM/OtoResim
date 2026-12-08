"""Alfa kenar renk temizleme (halo decontamination) ve matte yumusatma islemleri (T12)."""

import cv2
import numpy as np


def _validate_rgba(rgba: np.ndarray) -> None:
    """Girdi dizisinin H x W x 4 uint8 RGBA biciminde oldugunu dogrular."""
    if not isinstance(rgba, np.ndarray):
        raise ValueError("rgba bir numpy.ndarray olmalidir.")
    if rgba.ndim != 3 or rgba.shape[2] != 4:
        raise ValueError(f"rgba H x W x 4 boyutunda olmalidir, gelen: {rgba.shape}")
    if rgba.shape[0] <= 0 or rgba.shape[1] <= 0:
        raise ValueError("rgba yukseklik ve genislik sifirdan buyuk olmalidir.")
    if rgba.dtype != np.uint8:
        raise ValueError(f"rgba uint8 tipinde olmalidir, gelen: {rgba.dtype}")


def decontaminate_and_refine_alpha(rgba: np.ndarray, edge_radius: int = 2) -> np.ndarray:
    """Yari saydam kenar piksellerindeki renk sizmasini temizler ve alfa kenarini yumusatir.

    - `alpha == 255` olan ic katman pikselleri ve `alpha == 0` olan arka plan korunur.
    - Yari saydam kenar bandindaki (`0 < alpha < 255`) RGB degerleri en yakin katman on plan
      pikselinin RGB rengiyle (OpenCV distanceTransformWithLabels) degistirilir.
    - Yari saydam alfa kanali `edge_radius` tabanli Gauss filtresiyle temizlenir.
    """
    _validate_rgba(rgba)
    if isinstance(edge_radius, bool) or not isinstance(edge_radius, int) or edge_radius < 0:
        raise ValueError(
            f"edge_radius negatif olmayan bir tam sayi olmalidir, gelen: {edge_radius}"
        )

    out = rgba.copy()
    if edge_radius == 0:
        return out

    alpha = out[:, :, 3]
    solid_mask = alpha == 255
    transparent_mask = alpha == 0
    semi_mask = (~solid_mask) & (~transparent_mask)

    if not np.any(semi_mask):
        return out

    # En yakin ic katman pikselinden renk yayilimi icin kaynak maskeyi belirle
    source_mask = solid_mask
    if not np.any(source_mask):
        max_alpha = int(alpha.max())
        if max_alpha == 0:
            return out
        source_mask = alpha >= max(1, int(max_alpha * 0.8))

    if np.any(source_mask):
        dist_input = (~source_mask).astype(np.uint8)
        _dist, labels = cv2.distanceTransformWithLabels(
            dist_input,
            cv2.DIST_L2,
            5,
            labelType=cv2.DIST_LABEL_PIXEL,
        )
        max_label = int(labels.max())
        if max_label > 0:
            lut = np.zeros((max_label + 1, 3), dtype=np.uint8)
            lut[labels[source_mask]] = out[:, :, :3][source_mask]
            nearest_rgb = lut[labels]
            out[:, :, :3][semi_mask] = nearest_rgb[semi_mask]

    # Alfa matte'i yalnizca yari saydam kenar bandinda yumusat; ic ve dis sinirlari koru
    ksize = 2 * edge_radius + 1
    blurred_alpha = cv2.GaussianBlur(alpha.astype(np.float32), (ksize, ksize), 0.0)
    refined_alpha = alpha.copy()
    refined_alpha[semi_mask] = np.clip(np.round(blurred_alpha[semi_mask]), 1, 254).astype(np.uint8)
    refined_alpha[solid_mask] = 255
    refined_alpha[transparent_mask] = 0
    out[:, :, 3] = refined_alpha
    return out


def apply_alpha_mask_to_rgba(rgba: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Verilen 2B alfa maskesini RGBA goruntuye uygular (mevcut saydamlikla carpar)."""
    _validate_rgba(rgba)
    if not isinstance(mask, np.ndarray):
        raise ValueError("mask bir numpy.ndarray olmalidir.")

    if mask.ndim == 3 and mask.shape[2] == 1:
        mask_2d = mask[:, :, 0]
    elif mask.ndim == 2:
        mask_2d = mask
    else:
        raise ValueError(f"mask H x W veya H x W x 1 olmalidir, gelen: {mask.shape}")

    if mask_2d.shape[:2] != rgba.shape[:2]:
        raise ValueError(
            f"mask boyutlari rgba ile eslesmiyor: mask={mask_2d.shape}, rgba={rgba.shape[:2]}"
        )

    if mask_2d.dtype == np.bool_:
        mask_norm = mask_2d.astype(np.float32)
    elif np.issubdtype(mask_2d.dtype, np.floating):
        max_val = float(np.max(mask_2d)) if mask_2d.size > 0 else 1.0
        scale = 255.0 if max_val > 1.0 else 1.0
        mask_norm = np.clip(mask_2d.astype(np.float32) / scale, 0.0, 1.0)
    elif np.issubdtype(mask_2d.dtype, np.integer):
        mask_norm = np.clip(mask_2d.astype(np.float32) / 255.0, 0.0, 1.0)
    else:
        raise ValueError(f"Desteklenmeyen mask veri tipi: {mask_2d.dtype}")

    out = rgba.copy()
    combined_alpha = np.round(out[:, :, 3].astype(np.float32) * mask_norm)
    out[:, :, 3] = np.clip(combined_alpha, 0, 255).astype(np.uint8)
    return out
