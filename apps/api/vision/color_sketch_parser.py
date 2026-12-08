"""Renk kodlu eskiz ayristirma ve yonlu isik acisi cikarimi (T16)."""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass
from typing import Any

import cv2
import numpy as np

LIGHT_SEMANTIC_ROLES = frozenset({"light_direction", "light", "lighting", "light_ray"})
LIGHT_LABELS = frozenset({"light_direction", "light_arrow", "lighting"})


@dataclass(slots=True)
class LegendEntry:
    """Renk kodlu eskiz lejant ogesi."""

    color_hex: str
    label: str
    semantic_role: str = "object"


@dataclass(slots=True)
class ExtractedRegion:
    """Eskizden cikarilan tek bir anlamsal bolge ve sinir kutusu."""

    label: str
    semantic_role: str
    color_hex: str
    bbox: tuple[int, int, int, int]
    area_px: int
    mask: np.ndarray
    light_angle_deg: float | None = None

    def to_dict(self) -> dict[str, Any]:
        """Bolge verisini sozluk biciminde dondurur."""
        return asdict(self)


DEFAULT_COLOR_LEGEND: tuple[LegendEntry, ...] = (
    LegendEntry(color_hex="#FF0000", label="object_focus", semantic_role="object"),
    LegendEntry(color_hex="#00C853", label="accessory", semantic_role="object"),
    LegendEntry(color_hex="#0066FF", label="light_direction", semantic_role="light_direction"),
    LegendEntry(color_hex="#FFD600", label="key_highlight", semantic_role="object"),
    LegendEntry(color_hex="#9C27B0", label="atmosphere", semantic_role="atmosphere"),
)


def _validate_sketch_image(sketch_rgba: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Girdi goruntusunu dogrular ve RGB ile alpha kanallarini dondurur."""
    if not isinstance(sketch_rgba, np.ndarray):
        raise ValueError("sketch_rgba bir numpy.ndarray olmalidir.")
    if sketch_rgba.ndim != 3 or sketch_rgba.shape[2] not in (3, 4):
        raise ValueError(
            f"sketch_rgba H x W x 3 veya H x W x 4 boyutunda olmalidir, gelen: {sketch_rgba.shape}"
        )
    if sketch_rgba.shape[0] <= 0 or sketch_rgba.shape[1] <= 0:
        raise ValueError("sketch_rgba yukseklik ve genislik sifirdan buyuk olmalidir.")
    if sketch_rgba.dtype != np.uint8:
        raise ValueError(f"sketch_rgba uint8 tipinde olmalidir, gelen: {sketch_rgba.dtype}")

    rgb = sketch_rgba[:, :, :3]
    if sketch_rgba.shape[2] == 4:
        alpha = sketch_rgba[:, :, 3]
    else:
        alpha = np.full(sketch_rgba.shape[:2], 255, dtype=np.uint8)
    return rgb, alpha


def _parse_hex_rgb(color_hex: str) -> tuple[int, int, int]:
    """CSS hex rengini (R, G, B) uclusune cevirir."""
    raw = color_hex.strip().lstrip("#")
    if len(raw) == 3:
        raw = "".join(ch * 2 for ch in raw)
    if len(raw) < 6:
        raise ValueError(f"Gecersiz hex renk kodu: {color_hex}")
    r = int(raw[0:2], 16)
    g = int(raw[2:4], 16)
    b = int(raw[4:6], 16)
    return r, g, b


def _hex_to_opencv_hue(color_hex: str) -> int:
    """Hex rengini OpenCV HSV Hue (0..179) degerine donusturur."""
    r, g, b = _parse_hex_rgb(color_hex)
    pixel = np.array([[[r, g, b]]], dtype=np.uint8)
    hsv = cv2.cvtColor(pixel, cv2.COLOR_RGB2HSV)
    return int(hsv[0, 0, 0])


def _normalize_legend(
    legend: list[dict[str, Any] | LegendEntry] | None,
) -> list[LegendEntry]:
    """Kullanici lejantini standart LegendEntry listesine donusturur."""
    if not legend:
        return list(DEFAULT_COLOR_LEGEND)

    entries: list[LegendEntry] = []
    for item in legend:
        if isinstance(item, LegendEntry):
            entries.append(item)
            continue
        if not isinstance(item, dict):
            raise ValueError("Lejant ogeleri LegendEntry veya dict olmalidir.")
        color_hex = str(item.get("color_hex") or item.get("colorHex") or "").strip()
        label = str(item.get("label") or "object").strip()
        semantic_role = str(
            item.get("semantic_role") or item.get("semanticRole") or "object"
        ).strip()
        if not color_hex:
            raise ValueError("Lejant ogesinde color_hex alani zorunludur.")
        entries.append(LegendEntry(color_hex=color_hex, label=label, semantic_role=semantic_role))
    return entries


def _is_light_entry(entry: LegendEntry) -> bool:
    """Lejant ogesinin isik yonu / ok cizgisi olup olmadigini belirler."""
    return (
        entry.semantic_role.lower() in LIGHT_SEMANTIC_ROLES or entry.label.lower() in LIGHT_LABELS
    )


def _clean_binary_mask(mask: np.ndarray, *, min_area_px: int = 12) -> np.ndarray:
    """Morfolojik kapama/acma ile maske gurultusunu temizler."""
    if not np.any(mask):
        return mask

    kernel_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel_close)

    kernel_open = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    opened = cv2.morphologyEx(closed, cv2.MORPH_OPEN, kernel_open)
    if np.count_nonzero(opened) >= min_area_px:
        return opened
    return closed


def _estimate_directional_angle_deg(light_mask: np.ndarray) -> float | None:
    """Isik oku/cizgisi maskesinden yonlu aciyi (derece, -180..180) hesaplar."""
    ys, xs = np.nonzero(light_mask > 0)
    if xs.size < 2:
        return None

    pts = np.column_stack((xs.astype(np.float64), ys.astype(np.float64)))
    mean = pts.mean(axis=0)
    centered = pts - mean
    cov = np.cov(centered, rowvar=False)
    if cov.shape != (2, 2):
        return None

    eigvals, eigvecs = np.linalg.eigh(cov)
    principal = eigvecs[:, int(np.argmax(eigvals))]
    ux, uy = float(principal[0]), float(principal[1])

    proj = centered[:, 0] * ux + centered[:, 1] * uy
    perp = np.abs(-centered[:, 0] * uy + centered[:, 1] * ux)
    span = float(proj.max() - proj.min())

    if span > 1e-3:
        pos_thresh = float(proj.min()) + 0.62 * span
        neg_thresh = float(proj.min()) + 0.38 * span
        pos_perp = perp[proj >= pos_thresh]
        neg_perp = perp[proj <= neg_thresh]

        pos_spread = float(np.percentile(pos_perp, 95)) if pos_perp.size > 0 else 0.0
        neg_spread = float(np.percentile(neg_perp, 95)) if neg_perp.size > 0 else 0.0

        # Ok ucu govdeye gore daha genis yayilima sahiptir; simetrikse asagi-saga hizala.
        if neg_spread > pos_spread * 1.2:
            ux, uy = -ux, -uy
        elif abs(pos_spread - neg_spread) <= max(pos_spread, neg_spread, 1.0) * 0.2:
            if uy < 0 or (abs(uy) < 1e-6 and ux < 0):
                ux, uy = -ux, -uy

    angle = math.degrees(math.atan2(uy, ux))
    return round(float(angle), 2)


def _analyze_sketch(
    sketch_rgba: np.ndarray,
    legend: list[dict[str, Any] | LegendEntry] | None = None,
    hue_tol: int = 18,
) -> tuple[list[dict[str, Any]], float | None]:
    """Renk kodlu eskizi HSV kumelerine ayirip nesne bolgelerini ve isik acisini cikarir."""
    if hue_tol <= 0 or hue_tol > 90:
        raise ValueError(f"hue_tol (0, 90] araliginda olmalidir, gelen: {hue_tol}")

    rgb, alpha = _validate_sketch_image(sketch_rgba)
    entries = _normalize_legend(legend)
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)

    hue_ch = hsv[:, :, 0].astype(np.int16)
    sat_ch = hsv[:, :, 1]
    val_ch = hsv[:, :, 2]

    active_mask = (alpha > 16) & (sat_ch >= 40) & (val_ch >= 35)
    if not np.any(active_mask):
        return [], None

    # Her aktif piksel icin en yakin lejant rengini dairesel HSV Hue mesafesiyle esle
    entry_hues = np.array([_hex_to_opencv_hue(e.color_hex) for e in entries], dtype=np.int16)
    hue_distances = np.empty((len(entries), rgb.shape[0], rgb.shape[1]), dtype=np.int16)
    for idx, target_hue in enumerate(entry_hues):
        raw_diff = np.abs(hue_ch - int(target_hue))
        hue_distances[idx] = np.minimum(raw_diff, 180 - raw_diff)

    best_idx = np.argmin(hue_distances, axis=0)
    best_dist = np.take_along_axis(hue_distances, best_idx[None, :, :], axis=0)[0]
    matched_mask = active_mask & (best_dist <= hue_tol)

    light_mask = np.zeros(rgb.shape[:2], dtype=np.uint8)
    for idx, entry in enumerate(entries):
        if _is_light_entry(entry):
            light_mask[(matched_mask) & (best_idx == idx)] = 255

    light_angle_deg: float | None = None
    if np.any(light_mask):
        cleaned_light = _clean_binary_mask(light_mask, min_area_px=6)
        light_angle_deg = _estimate_directional_angle_deg(cleaned_light)

    regions: list[dict[str, Any]] = []
    min_component_area = 12

    for idx, entry in enumerate(entries):
        if _is_light_entry(entry):
            continue

        entry_mask = np.zeros(rgb.shape[:2], dtype=np.uint8)
        entry_mask[(matched_mask) & (best_idx == idx)] = 255
        if not np.any(entry_mask):
            continue

        cleaned = _clean_binary_mask(entry_mask, min_area_px=min_component_area)
        num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(cleaned, connectivity=8)

        for comp_id in range(1, num_labels):
            area = int(stats[comp_id, cv2.CC_STAT_AREA])
            if area < min_component_area:
                continue

            x = int(stats[comp_id, cv2.CC_STAT_LEFT])
            y = int(stats[comp_id, cv2.CC_STAT_TOP])
            w = int(stats[comp_id, cv2.CC_STAT_WIDTH])
            h = int(stats[comp_id, cv2.CC_STAT_HEIGHT])

            comp_mask = np.where(labels == comp_id, np.uint8(255), np.uint8(0))
            region = ExtractedRegion(
                label=entry.label,
                semantic_role=entry.semantic_role,
                color_hex=entry.color_hex,
                bbox=(x, y, w, h),
                area_px=area,
                mask=comp_mask,
                light_angle_deg=light_angle_deg,
            )
            regions.append(region.to_dict())

    regions.sort(key=lambda item: (-item["area_px"], item["bbox"][1], item["bbox"][0]))
    return regions, light_angle_deg


def extract_color_regions(
    sketch_rgba: np.ndarray,
    legend: list[dict[str, Any] | LegendEntry] | None = None,
    hue_tol: int = 18,
) -> list[dict[str, Any]]:
    """Renk kodlu eskizden nesne maskelerini, sinir kutularini ve isik acisini cikarir."""
    regions, _ = _analyze_sketch(sketch_rgba, legend=legend, hue_tol=hue_tol)
    return regions


def parse_sketch_and_lighting(
    sketch_rgba: np.ndarray,
    legend: list[dict[str, Any] | LegendEntry] | None = None,
    hue_tol: int = 18,
) -> dict[str, Any]:
    """Eskizdeki nesne bolgelerini ve yonlu isik bilgisini birlesik sozluk olarak dondurur."""
    regions, light_angle_deg = _analyze_sketch(sketch_rgba, legend=legend, hue_tol=hue_tol)
    return {
        "objects": regions,
        "light_angle_deg": light_angle_deg,
        "region_count": len(regions),
    }
