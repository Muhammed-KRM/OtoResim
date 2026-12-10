"""Extract-Erase-Complete akilli katman ayristirici (T20)."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import re
from collections.abc import Callable
from typing import Any

import cv2
import numpy as np
from PIL import Image

from api.config import get_settings
from api.core.exceptions import ProviderError
from api.core.observability import trace_call
from api.db.log_repository import LogRepository
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.vision.deterministic_fill import (
    DEFAULT_COMPLEXITY_THRESHOLD,
    compute_context_crop_box,
    compute_hole_complexity,
    fill_background_hole,
)
from api.vision.sam2_segmenter import (
    Sam2EncodedImage,
    Sam2OnnxSegmenter,
    fallback_box_grabcut_mask,
    get_sam2_segmenter,
)
from api.vision.svg_vectorizer import vectorize_rgba_object_to_svg
from api.vision.vlm_object_planner import normalize_planned_objects, plan_semantic_objects

_Z_ORDER_SYSTEM_PROMPT = (
    "Sen OtoResim sahne katman siralama planlayicisisin. "
    "Verilen nesne kutularini ve etiketlerini derinlige gore arkadan one (z-order) sirala. "
    'Sadece JSON dondur: {"order": [0, 1, ...]}.'
)


def encode_rgba_to_png_b64(rgba: np.ndarray) -> str:
    """RGBA numpy dizisini kayipsiz PNG base64 metnine kodlar."""
    img = Image.fromarray(rgba, mode="RGBA")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def decode_png_b64_to_rgba(b64_str: str) -> np.ndarray:
    """Base64 veya data URI PNG metnini H x W x 4 uint8 RGBA dizisine cozer."""
    raw = b64_str.strip()
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1]
    img_bytes = base64.b64decode(raw, validate=True)
    with Image.open(io.BytesIO(img_bytes)) as img:
        return np.array(img.convert("RGBA"), dtype=np.uint8)


def _decode_mask_b64(mask_b64: str, expected_shape: tuple[int, int]) -> np.ndarray:
    raw = mask_b64.strip()
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1]
    img_bytes = base64.b64decode(raw, validate=True)
    with Image.open(io.BytesIO(img_bytes)) as img:
        gray = np.array(img.convert("L"), dtype=np.uint8)
    if gray.shape != expected_shape:
        gray = cv2.resize(
            gray,
            (expected_shape[1], expected_shape[0]),
            interpolation=cv2.INTER_NEAREST,
        )
    return gray > 0


def _parse_bbox(raw_bbox: Any, img_w: int, img_h: int) -> tuple[int, int, int, int] | None:
    if isinstance(raw_bbox, dict):
        vals = [
            raw_bbox.get("x", 0),
            raw_bbox.get("y", 0),
            raw_bbox.get("width", raw_bbox.get("w", 0)),
            raw_bbox.get("height", raw_bbox.get("h", 0)),
        ]
    elif isinstance(raw_bbox, (list, tuple)) and len(raw_bbox) == 4:
        vals = list(raw_bbox)
    else:
        return None

    try:
        x, y, w, h = (int(round(float(v))) for v in vals)
    except (TypeError, ValueError):
        return None

    x1 = max(0, min(img_w, x))
    y1 = max(0, min(img_h, y))
    x2 = max(0, min(img_w, x + max(0, w)))
    y2 = max(0, min(img_h, y + max(0, h)))
    if x2 <= x1 or y2 <= y1:
        return None
    return (x1, y1, x2 - x1, y2 - y1)


def _compute_tight_bbox(mask_bool: np.ndarray) -> tuple[int, int, int, int] | None:
    if not np.any(mask_bool):
        return None
    ys, xs = np.where(mask_bool)
    x1, x2 = int(xs.min()), int(xs.max())
    y1, y2 = int(ys.min()), int(ys.max())
    return (x1, y1, x2 - x1 + 1, y2 - y1 + 1)


def _rgb_median_hex(rgb_pixels: np.ndarray) -> str:
    """RGB piksel dizisinin medyan rengini #RRGGBB olarak dondurur."""
    if rgb_pixels.size == 0:
        return "#E8B204"
    med = np.median(rgb_pixels.reshape(-1, 3), axis=0)
    r, g, b = (max(0, min(255, int(round(float(c))))) for c in med)
    return f"#{r:02X}{g:02X}{b:02X}"


def _trace_mask_to_svg_markup(crop_mask: np.ndarray) -> str:
    """Ikili yerel maskeyi delik destekli (evenodd) SVG <path> isaretlemesine cevirir."""
    h, w = crop_mask.shape[:2]
    if h <= 0 or w <= 0 or not np.any(crop_mask):
        return ""

    mask_u8 = np.where(crop_mask, 255, 0).astype(np.uint8)
    padded = cv2.copyMakeBorder(mask_u8, 1, 1, 1, 1, cv2.BORDER_CONSTANT, value=0)
    up = cv2.resize(
        padded,
        ((w + 2) * 2, (h + 2) * 2),
        interpolation=cv2.INTER_LINEAR,
    )
    _, up_bin = cv2.threshold(up, 127, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(up_bin, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)

    subpaths: list[str] = []
    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < 6.0:
            continue
        peri = cv2.arcLength(cnt, True)
        eps = max(0.75, min(2.4, 0.0022 * peri))
        approx = cv2.approxPolyDP(cnt, eps, True)
        pts = approx.reshape(-1, 2)
        if len(pts) < 3:
            continue
        coords: list[str] = []
        for idx, (px, py) in enumerate(pts):
            sx = max(0.0, min(float(w), (float(px) / 2.0) - 1.0))
            sy = max(0.0, min(float(h), (float(py) / 2.0) - 1.0))
            cmd = "M" if idx == 0 else "L"
            coords.append(f"{cmd} {sx:.2f} {sy:.2f}")
        subpaths.append(" ".join(coords) + " Z")

    if not subpaths:
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" '
            f'width="{w}" height="{h}"><path fill-rule="evenodd" '
            f'd="M 0 0 L {w} 0 L {w} {h} L 0 {h} Z"/></svg>'
        )

    d_all = " ".join(subpaths)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" '
        f'width="{w}" height="{h}"><path fill-rule="evenodd" d="{d_all}"/></svg>'
    )


def _strip_opaque_outer_canvas(image_rgba: np.ndarray, alpha_mask: np.ndarray) -> np.ndarray:
    """Tam opak yuklenen gorsellerde dis tuval cercevesini baglanti analiziyle ayirir."""
    if float(np.mean(alpha_mask)) <= 0.96:
        return alpha_mask

    img_h, img_w = image_rgba.shape[:2]
    rgb = image_rgba[:, :, :3]
    border = np.concatenate(
        [rgb[0, :, :], rgb[-1, :, :], rgb[:, 0, :], rgb[:, -1, :]],
        axis=0,
    ).astype(np.float32)
    border_std = float(np.mean(np.std(border, axis=0)))
    if border_std >= 20.0:
        return alpha_mask

    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    border_lab = np.concatenate(
        [lab[0, :, :], lab[-1, :, :], lab[:, 0, :], lab[:, -1, :]],
        axis=0,
    )
    med_lab = np.median(border_lab, axis=0)
    dist_lab = np.linalg.norm(lab - med_lab, axis=2)
    bg_cand = (dist_lab < 13.5).astype(np.uint8)
    num_l, lmap, _, _ = cv2.connectedComponentsWithStats(bg_cand, connectivity=8)
    if num_l <= 1:
        return alpha_mask

    edge_labels: set[int] = set()
    edge_labels.update(int(v) for v in np.unique(lmap[0, :]) if v > 0)
    edge_labels.update(int(v) for v in np.unique(lmap[-1, :]) if v > 0)
    edge_labels.update(int(v) for v in np.unique(lmap[:, 0]) if v > 0)
    edge_labels.update(int(v) for v in np.unique(lmap[:, -1]) if v > 0)
    if not edge_labels:
        return alpha_mask

    outer_bg = np.isin(lmap, list(edge_labels))
    stripped = alpha_mask & (~outer_bg)
    if int(np.sum(stripped)) < max(64, int(0.03 * img_h * img_w)):
        return alpha_mask
    return stripped


def _detect_backing_plate(
    dark_mask: np.ndarray,
    non_dark_mask: np.ndarray,
    fg_mask: np.ndarray,
) -> np.ndarray | None:
    """Ic rozet/altigen plakasi varsa siyah deliksiz kapali alan maskesini cikarir."""
    dark_count = int(np.sum(dark_mask))
    non_dark_count = int(np.sum(non_dark_mask))
    fg_count = int(np.sum(fg_mask))
    if dark_count < max(80, int(0.15 * fg_count)) or non_dark_count < 32:
        return None

    dark_u8 = np.where(dark_mask, 255, 0).astype(np.uint8)
    contours, _ = cv2.findContours(dark_u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None

    largest_cnt = max(contours, key=cv2.contourArea)
    hull = cv2.convexHull(largest_cnt)
    hull_area = float(cv2.contourArea(hull))
    if hull_area < 0.25 * float(fg_count):
        return None

    filled_plate = np.zeros_like(dark_u8)
    cv2.drawContours(filled_plate, [hull], -1, 255, thickness=-1)
    plate_bool = filled_plate > 0
    dark_fill_ratio = float(np.sum(plate_bool & dark_mask)) / max(1.0, hull_area)
    if dark_fill_ratio < 0.28:
        return None
    enclosed_non_dark = int(np.sum(plate_bool & non_dark_mask))
    if enclosed_non_dark < max(32, int(0.18 * non_dark_count)):
        return None
    if int(np.sum(plate_bool & (~dark_mask))) < max(24, int(0.05 * hull_area)):
        return None
    return plate_bool


def _assign_leftover_voronoi(
    base_labels: np.ndarray,
    target_mask: np.ndarray,
) -> np.ndarray:
    """Hedef maskedeki etiketsiz pikselleri en yakin gecerli bilesene atar."""
    result = base_labels.copy()
    valid_seed = result > 0
    missing = target_mask & (~valid_seed)
    if not np.any(missing) or not np.any(valid_seed):
        return result

    _, nearest_idx = cv2.distanceTransformWithLabels(
        np.where(valid_seed, 0, 255).astype(np.uint8),
        cv2.DIST_L2,
        cv2.DIST_MASK_PRECISE,
        labelType=cv2.DIST_LABEL_PIXEL,
    )
    seed_ys, seed_xs = np.where(valid_seed)
    # distanceTransformWithLabels 1-tabanli piksel indeksi verir
    flat_labels = result[seed_ys, seed_xs]
    miss_ys, miss_xs = np.where(missing)
    pix_ids = nearest_idx[miss_ys, miss_xs] - 1
    valid_lookup = (pix_ids >= 0) & (pix_ids < len(flat_labels))
    result[miss_ys[valid_lookup], miss_xs[valid_lookup]] = flat_labels[pix_ids[valid_lookup]]
    return result


def split_graphic_into_sublayers(
    image_rgba: np.ndarray,
    *,
    base_name: str = "Logo",
    vectorize: bool = False,
    max_parts: int = 20,
) -> list[dict[str, Any]]:
    """Cok tonlu/parcali bir logoyu kontur ve renk yuzeylerine gore alt katmanlara ayirir.

    Yatay duz kesik atmaz: dis cerceve, goz detayi, 3B yan kenarlar, ust figur,
    alt kaide ve deliksiz ic rozet zemini baglanti + renk yuzeyi grafigiyle ayrilir.
    """
    if image_rgba.ndim != 3 or image_rgba.shape[2] != 4:
        return []

    img_h, img_w = image_rgba.shape[:2]
    alpha = image_rgba[:, :, 3]
    alpha_fg = alpha > 12
    fg_mask = _strip_opaque_outer_canvas(image_rgba, alpha_fg)
    fg_count = int(np.sum(fg_mask))
    if fg_count < 16:
        return []

    rgb = image_rgba[:, :, :3]
    fg_rgb = rgb[fg_mask].astype(np.float32)
    rgb_std = float(np.mean(np.std(fg_rgb, axis=0)))

    # Tek renkli sentetik sekillerde tek-katman davranisini koru
    if rgb_std < 10.0:
        bbox = _compute_tight_bbox(fg_mask)
        if bbox is None:
            return []
        bx, by, bw, bh = bbox
        fill_hex = _rgb_median_hex(fg_rgb)
        crop_mask = fg_mask[by : by + bh, bx : bx + bw]
        item: dict[str, Any] = {
            "type": "vector" if vectorize else "foreground_object",
            "label": f"{base_name} Özne",
            "semanticRole": "subject",
            "bbox": bbox,
            "area": fg_count,
            "mask": fg_mask,
            "explicit_z": 1,
            "fillHex": fill_hex,
        }
        if vectorize:
            item["svgMarkup"] = _trace_mask_to_svg_markup(crop_mask)
        return [item]

    # Kenar koruyucu filtre sadece segmentasyon maskesini temizlemek icin kullanilir
    smooth_rgb = cv2.bilateralFilter(rgb, d=7, sigmaColor=28, sigmaSpace=7)
    lab_img = cv2.cvtColor(smooth_rgb, cv2.COLOR_RGB2LAB)
    fg_lab = lab_img[fg_mask].astype(np.float32)

    num_clusters = min(5, max(3, fg_count // 180))
    cv2.setRNGSeed(42)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 24, 0.4)
    _, labels_1d, centers = cv2.kmeans(
        fg_lab,
        num_clusters,
        None,
        criteria,
        3,
        cv2.KMEANS_PP_CENTERS,
    )
    labels_flat = labels_1d.ravel()
    order_by_l = np.argsort(centers[:, 0])
    dark_id = int(order_by_l[0])
    dark_base_l = float(centers[dark_id][0])
    # Siyah kontur (#120A06) ile cok koyu kahverengi rozet zemini (#24160D) ayni koyu esikte yakala
    dark_cids = [
        int(cid)
        for cid in order_by_l
        if int(cid) == dark_id
        or (float(centers[cid][0]) < 46.0 and float(centers[cid][0]) - dark_base_l < 16.0)
    ]
    if len(dark_cids) >= len(order_by_l):
        dark_cids = [dark_id]

    cluster_map = np.full((img_h, img_w), -1, dtype=np.int32)
    fg_ys, fg_xs = np.where(fg_mask)
    cluster_map[fg_ys, fg_xs] = labels_flat

    dark_mask = np.isin(cluster_map, dark_cids)
    non_dark_mask = fg_mask & (~dark_mask)

    backing_plate_mask = _detect_backing_plate(dark_mask, non_dark_mask, fg_mask)
    backing_override_rgba: np.ndarray | None = None
    if backing_plate_mask is not None:
        # Ic rozet plakasini siyah delik kalmayacak sekilde tamamla
        backing_rgb_med = np.median(rgb[dark_mask & backing_plate_mask], axis=0).astype(np.uint8)
        completed_rgb = rgb.copy()
        hole_in_plate = (backing_plate_mask & (~dark_mask)).astype(np.uint8) * 255
        if np.any(hole_in_plate):
            seed_rgb = np.where(
                (dark_mask & backing_plate_mask)[:, :, None],
                rgb,
                backing_rgb_med[None, None, :],
            ).astype(np.uint8)
            inpainted = cv2.inpaint(seed_rgb, hole_in_plate, 7, cv2.INPAINT_TELEA)
            completed_rgb[backing_plate_mask] = inpainted[backing_plate_mask]
        completed_alpha = np.where(backing_plate_mask, 255, 0).astype(np.uint8)
        backing_override_rgba = np.dstack([completed_rgb, completed_alpha])

    # On plan kumelerini algisal renk ailelerine gore birlestir (orn. kahverengi bevel vs altin)
    non_dark_ids = [int(cid) for cid in order_by_l if int(cid) not in dark_cids]
    color_families: list[list[int]] = []
    for cid in non_dark_ids:
        c_vec = centers[cid]
        placed = False
        for fam in color_families:
            rep = centers[fam[0]]
            # Parlaklik ve renk tonu yakin ise ayni yuzey ailesinde tut
            if float(np.linalg.norm(c_vec - rep)) < 17.5:
                fam.append(cid)
                placed = True
                break
        if not placed:
            color_families.append([cid])

    # Yuksek ic gradyan bariyerleri ince bitisik parcalari (masa/ayak/govde) ayirmaya yardim eder
    gray_smooth = cv2.cvtColor(smooth_rgb, cv2.COLOR_RGB2GRAY)
    grad_x = cv2.Sobel(gray_smooth, cv2.CV_32F, 1, 0, ksize=3)
    grad_y = cv2.Sobel(gray_smooth, cv2.CV_32F, 0, 1, ksize=3)
    grad_mag = np.hypot(grad_x, grad_y)
    strong_edge = grad_mag > max(68.0, float(np.percentile(grad_mag[fg_mask], 88)))

    min_part_area = max(18, int(0.0014 * fg_count))
    raw_components: list[dict[str, Any]] = []
    fg_bbox = _compute_tight_bbox(fg_mask)
    fg_bbox_area = max(1, (fg_bbox[2] * fg_bbox[3]) if fg_bbox else fg_count)

    for fam_idx, fam_cids in enumerate(color_families):
        fam_mask = np.isin(cluster_map, fam_cids) & non_dark_mask
        fam_area = int(np.sum(fam_mask))
        if fam_area < 4:
            continue

        # Ince gradyan sinirini hafifce keserek renk aileleri icindeki yapisik bloklari ayir
        seed_mask = fam_mask.copy()
        if fam_area > 400 and img_h >= 80 and img_w >= 80:
            eroded = cv2.erode(
                np.where(fam_mask & (~strong_edge), 255, 0).astype(np.uint8),
                np.ones((2, 2), dtype=np.uint8),
            ) > 0
            if int(np.sum(eroded)) >= int(0.45 * fam_area):
                seed_mask = eroded

        seed_u8 = np.where(seed_mask, 255, 0).astype(np.uint8)
        num_cc, cc_map, stats, _ = cv2.connectedComponentsWithStats(seed_u8, connectivity=8)

        # Kucuk artakalanlari ayni aile icindeki ana bilesenlere voronoi ile bagla
        valid_ids = [
            cid
            for cid in range(1, num_cc)
            if int(stats[cid, cv2.CC_STAT_AREA]) >= min_part_area
        ]
        if not valid_ids:
            valid_ids = list(range(1, num_cc))

        kept_map = np.where(np.isin(cc_map, valid_ids), cc_map, 0).astype(np.int32)
        assigned_map = _assign_leftover_voronoi(kept_map, fam_mask)

        fam_lab_l = float(np.mean([centers[c][0] for c in fam_cids]))
        is_warm_brown = fam_lab_l < float(np.median(centers[non_dark_ids, 0])) - 6.0

        for cid in valid_ids:
            pmask = assigned_map == cid
            parea = int(np.sum(pmask))
            if parea < 8:
                continue
            pbbox = _compute_tight_bbox(pmask)
            if pbbox is None:
                continue
            bx, by, bw, bh = pbbox
            fill_ratio = float(parea) / float(max(1, bw * bh))
            bbox_ratio = float(bw * bh) / float(fg_bbox_area)
            raw_components.append(
                {
                    "mask": pmask,
                    "bbox": pbbox,
                    "area": parea,
                    "fam_idx": fam_idx,
                    "mean_l": fam_lab_l,
                    "is_brown_facet": is_warm_brown,
                    "fill_ratio": fill_ratio,
                    "bbox_ratio": bbox_ratio,
                    "center_x": bx + bw / 2.0,
                    "center_y": by + bh / 2.0,
                }
            )

    # Cok fazla mikro parca varsa en anlamli max_parts parcayi tutup kucukleri yakin olana birlestir
    max_fg_slots = max(3, max_parts - 1)
    if len(raw_components) > max_fg_slots:
        raw_components.sort(
            key=lambda c: (
                1 if (c["bbox_ratio"] > 0.48 and c["fill_ratio"] < 0.34) else 0,
                c["area"],
            ),
            reverse=True,
        )
        kept_comps = raw_components[:max_fg_slots]
    else:
        kept_comps = raw_components

    if not kept_comps:
        return []

    part_id_map = np.zeros((img_h, img_w), dtype=np.int32)
    for idx, comp in enumerate(kept_comps, start=1):
        part_id_map[comp["mask"]] = idx
    part_id_map = _assign_leftover_voronoi(part_id_map, non_dark_mask)

    fg_cx = (fg_bbox[0] + fg_bbox[2] / 2.0) if fg_bbox else img_w / 2.0
    fg_cy = (fg_bbox[1] + fg_bbox[3] / 2.0) if fg_bbox else img_h / 2.0
    side_counter = 0
    upper_counter = 0
    lower_counter = 0
    detail_counter = 0

    sublayers: list[dict[str, Any]] = []
    used_mask = np.zeros((img_h, img_w), dtype=bool)

    if backing_plate_mask is not None and backing_override_rgba is not None:
        pbbox = _compute_tight_bbox(backing_plate_mask)
        if pbbox is not None:
            bx, by, bw, bh = pbbox
            plate_crop_mask = backing_plate_mask[by : by + bh, bx : bx + bw]
            plate_hex = _rgb_median_hex(backing_override_rgba[:, :, :3][backing_plate_mask])
            plate_item: dict[str, Any] = {
                "type": "vector" if vectorize else "foreground_object",
                "label": f"{base_name} · İç Zemin Plakası",
                "semanticRole": "backing_plate",
                "bbox": pbbox,
                "area": int(np.sum(backing_plate_mask)),
                "mask": dark_mask,
                "override_rgba": backing_override_rgba,
                "explicit_z": 1,
                "fillHex": plate_hex,
            }
            if vectorize:
                plate_item["svgMarkup"] = _trace_mask_to_svg_markup(plate_crop_mask)
            sublayers.append(plate_item)
            used_mask |= dark_mask

    for idx, comp in enumerate(kept_comps, start=1):
        final_mask = part_id_map == idx
        area = int(np.sum(final_mask))
        if area < 4:
            continue
        bbox = _compute_tight_bbox(final_mask)
        if bbox is None:
            continue
        bx, by, bw, bh = bbox
        used_mask |= final_mask

        fill_ratio = float(area) / float(max(1, bw * bh))
        bbox_ratio = float(bw * bh) / float(fg_bbox_area)
        cx = bx + bw / 2.0
        cy = by + bh / 2.0

        is_outer_ring = bbox_ratio > 0.48 and fill_ratio < 0.34
        is_brown_facet = bool(comp["is_brown_facet"])
        is_small_detail = (
            (not is_brown_facet)
            and area < max(48, int(0.018 * fg_count))
            and cy < fg_cy * 1.05
        )

        if is_outer_ring:
            label = f"{base_name} · Dış Çerçeve"
            role = "outer_frame"
            z_idx = 2
        elif is_brown_facet:
            side_counter += 1
            if cx < fg_cx - 0.08 * img_w:
                pos_tag = "Sol"
            elif cx > fg_cx + 0.08 * img_w:
                pos_tag = "Sağ"
            else:
                pos_tag = "Orta"
            label = f"{base_name} · {pos_tag} Kahverengi Kenar {side_counter}"
            role = "bevel_side"
            z_idx = 10 + side_counter
        elif is_small_detail:
            detail_counter += 1
            suffix = f" {detail_counter}" if detail_counter > 1 else ""
            label = f"{base_name} · Göz / İç Detay{suffix}"
            role = "eye_detail"
            z_idx = 18 + detail_counter
        elif cy < fg_cy:
            upper_counter += 1
            label = (
                f"{base_name} · Üst Figür"
                if upper_counter == 1
                else f"{base_name} · Üst Figür Parçası {upper_counter}"
            )
            role = "subject_upper"
            z_idx = 5 + upper_counter
        else:
            lower_counter += 1
            label = (
                f"{base_name} · Alt Kaide / Masa"
                if lower_counter == 1
                else f"{base_name} · Alt Ayak / Tabla {lower_counter}"
            )
            role = "subject_lower"
            z_idx = 3 + lower_counter

        fill_hex = _rgb_median_hex(rgb[final_mask])
        crop_mask = final_mask[by : by + bh, bx : bx + bw]
        part_item: dict[str, Any] = {
            "type": "vector" if vectorize else "foreground_object",
            "label": label,
            "semanticRole": role,
            "bbox": bbox,
            "area": area,
            "mask": final_mask,
            "explicit_z": z_idx,
            "fillHex": fill_hex,
        }
        if vectorize:
            part_item["svgMarkup"] = _trace_mask_to_svg_markup(crop_mask)
        sublayers.append(part_item)

    # Koyu kontur/detaylar rozet plakasi degilse veya plaka disinda kaldiysa koyu katman ekle
    remaining_dark = fg_mask & (~used_mask)
    if int(np.sum(remaining_dark)) >= 4:
        dbbox = _compute_tight_bbox(remaining_dark)
        if dbbox is not None:
            bx, by, bw, bh = dbbox
            dark_crop = remaining_dark[by : by + bh, bx : bx + bw]
            dark_hex = _rgb_median_hex(rgb[remaining_dark])
            dark_item: dict[str, Any] = {
                "type": "vector" if vectorize else "foreground_object",
                "label": f"{base_name} · Kontur & Koyu Detaylar",
                "semanticRole": "detail_shadow",
                "bbox": dbbox,
                "area": int(np.sum(remaining_dark)),
                "mask": remaining_dark,
                "explicit_z": 25,
                "fillHex": dark_hex,
            }
            if vectorize:
                dark_item["svgMarkup"] = _trace_mask_to_svg_markup(dark_crop)
            sublayers.append(dark_item)

    sublayers.sort(key=lambda item: int(item.get("explicit_z") or 0))
    return sublayers


def _detect_foreground_candidates(image_rgba: np.ndarray) -> list[dict[str, Any]]:
    """Proxy yokken bagli bilesen / kontur analiziyle on plan nesne maskelerini bulur."""
    img_h, img_w = image_rgba.shape[:2]
    total_area = img_h * img_w
    min_area = max(16, int(0.001 * total_area))
    alpha = image_rgba[:, :, 3]
    rgb = image_rgba[:, :, :3]

    has_transparency = bool(np.any(alpha == 0) and np.any(alpha > 0))
    if has_transparency:
        fg_mask = (alpha > 0).astype(np.uint8)
    else:
        # Tam opak gorselde kenar medyani veya kenar konturuyla on plan ayristirma
        border_pixels = np.concatenate(
            [
                rgb[0, :, :],
                rgb[-1, :, :],
                rgb[:, 0, :],
                rgb[:, -1, :],
            ],
            axis=0,
        ).astype(np.float32)
        bg_median = np.median(border_pixels, axis=0)
        border_std = float(np.mean(np.std(border_pixels, axis=0)))

        if border_std < 28.0:
            dist = np.linalg.norm(rgb.astype(np.float32) - bg_median, axis=2)
            fg_mask = (dist > 28.0).astype(np.uint8)
        else:
            gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
            edges = cv2.Canny(gray, 60, 160)
            closed = cv2.morphologyEx(
                edges,
                cv2.MORPH_CLOSE,
                cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)),
            )
            contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            fg_mask = np.zeros((img_h, img_w), dtype=np.uint8)
            for cnt in contours:
                area = cv2.contourArea(cnt)
                if min_area <= area <= 0.80 * total_area:
                    cv2.drawContours(fg_mask, [cnt], -1, 1, thickness=-1)

    num_labels, labels_map, stats, _ = cv2.connectedComponentsWithStats(fg_mask, connectivity=8)
    candidates: list[dict[str, Any]] = []
    for comp_idx in range(1, num_labels):
        area = int(stats[comp_idx, cv2.CC_STAT_AREA])
        if area < min_area or area > int(0.90 * total_area):
            continue
        x = int(stats[comp_idx, cv2.CC_STAT_LEFT])
        y = int(stats[comp_idx, cv2.CC_STAT_TOP])
        w = int(stats[comp_idx, cv2.CC_STAT_WIDTH])
        h = int(stats[comp_idx, cv2.CC_STAT_HEIGHT])
        candidates.append(
            {
                "type": "foreground_object",
                "label": f"object_{len(candidates) + 1}",
                "bbox": (x, y, w, h),
                "area": area,
                "mask": labels_map == comp_idx,
            }
        )
    return candidates


def _extract_z_order_from_completion(completion: dict[str, Any], count: int) -> list[int] | None:
    choices = completion.get("choices")
    if not isinstance(choices, list) or not choices:
        return None
    msg = choices[0].get("message", {}) if isinstance(choices[0], dict) else {}
    content = str(msg.get("content") or "").strip()
    if not content:
        return None

    parsed: Any = None
    try:
        parsed = json.loads(content)
    except ValueError:
        match = re.search(r"\{.*\}", content, re.DOTALL)
        if match:
            try:
                parsed = json.loads(match.group(0))
            except ValueError:
                return None

    if not isinstance(parsed, dict):
        return None
    order = parsed.get("order") or parsed.get("z_order")
    if not isinstance(order, list) or len(order) != count:
        return None
    try:
        indices = [int(i) for i in order]
    except (TypeError, ValueError):
        return None
    if sorted(indices) != list(range(count)):
        return None
    return indices


class LayerDecomposer:
    """Extract-Erase-Complete mimarisiyle pikseli korunan katman ayristirici."""

    def __init__(
        self,
        proxy_client: AntigravityProxyClient | None = None,
        log_repo: LogRepository | None = None,
        complexity_threshold: float = DEFAULT_COMPLEXITY_THRESHOLD,
        ai_fill_fn: Callable[..., np.ndarray] | None = None,
        segmenter: Sam2OnnxSegmenter | None = None,
    ) -> None:
        self._proxy_client = proxy_client
        self._log_repo = log_repo
        self._complexity_threshold = complexity_threshold
        self._ai_fill_fn = ai_fill_fn
        self._segmenter = segmenter

    @staticmethod
    def _clean_isolated_speckles(
        mask: np.ndarray,
        *,
        kind: str,
        pos_pts: list[tuple[float, float]],
        shape_hint: str = "organic",
    ) -> np.ndarray:
        """Kopuk kucuk benekleri ve sub_part cevresindeki gereksiz parcalari temizler."""
        area_total = int(np.sum(mask))
        if area_total < 8 or kind == "text_block":
            return mask

        m_u8 = np.where(mask, 255, 0).astype(np.uint8)
        num_cc, cc_map, stats, centroids = cv2.connectedComponentsWithStats(m_u8, connectivity=8)
        if num_cc <= 1:
            return mask

        if kind == "sub_part":
            # Alt parcada (orn. goz) yalnizca pozitif noktayi iceren en yakin tek bileseni tut
            chosen_cid = -1
            if pos_pts:
                best_d = 1e18
                for cid in range(1, num_cc):
                    if int(stats[cid, cv2.CC_STAT_AREA]) < 6:
                        continue
                    comp_m = cc_map == cid
                    for px, py in pos_pts:
                        ix = max(0, min(mask.shape[1] - 1, int(round(px))))
                        iy = max(0, min(mask.shape[0] - 1, int(round(py))))
                        if comp_m[iy, ix]:
                            chosen_cid = cid
                            break
                        cx, cy = float(centroids[cid][0]), float(centroids[cid][1])
                        d = (cx - px) ** 2 + (cy - py) ** 2
                        if d < best_d:
                            best_d = d
                            chosen_cid = cid
                    if chosen_cid == cid and any(
                        comp_m[
                            max(0, min(mask.shape[0] - 1, int(round(py)))),
                            max(0, min(mask.shape[1] - 1, int(round(px)))),
                        ]
                        for px, py in pos_pts
                    ):
                        break
            if chosen_cid <= 0:
                chosen_cid = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
            cleaned = cc_map == chosen_cid
            if shape_hint == "circle" and int(np.sum(cleaned)) > 64:
                # Yuvarlak ic detayin disindaki ince koyu sacaklari yumusakca kirp
                opened = cv2.morphologyEx(
                    np.where(cleaned, 255, 0).astype(np.uint8),
                    cv2.MORPH_OPEN,
                    cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)),
                ) > 0
                if int(np.sum(opened)) >= int(0.55 * int(np.sum(cleaned))):
                    cleaned = opened
            return cleaned

        min_keep = max(24, int(0.012 * area_total))
        kept = np.zeros_like(mask)
        for cid in range(1, num_cc):
            if int(stats[cid, cv2.CC_STAT_AREA]) >= min_keep:
                kept |= cc_map == cid
        return kept if np.any(kept) else mask

    async def _amodal_complete_occluded_object(
        self,
        image_rgba: np.ndarray,
        omask: np.ndarray,
        occluder_union: np.ndarray,
        *,
        ai_budget: dict[str, int] | None = None,
    ) -> tuple[np.ndarray, np.ndarray | None]:
        """Ustteki obje (orn. bukalemun) kaldirilinca alttaki objenin (masa) eksigini tamamlar."""
        img_h, img_w = image_rgba.shape[:2]
        if not np.any(occluder_union) or int(np.sum(omask)) < 16:
            return omask, None

        m_u8 = np.where(omask, 255, 0).astype(np.uint8)
        cnts, _ = cv2.findContours(m_u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not cnts:
            return omask, None
        # Kucuk kopuk parcalar zarfi sismesin diye yalnizca anlamli konturlari kullan
        min_cnt = max(12.0, 0.02 * float(np.sum(omask)))
        big_cnts = [c for c in cnts if cv2.contourArea(c) >= min_cnt] or cnts
        hull = cv2.convexHull(np.vstack(big_cnts))
        hull_u8 = np.zeros((img_h, img_w), dtype=np.uint8)
        cv2.drawContours(hull_u8, [hull], -1, 255, thickness=-1)
        hull_mask = hull_u8 > 0

        # Sadece ustteki objenin kapattigi disbukey zarf ici bosluklari tamamla
        amodal_hole = hull_mask & (~omask) & occluder_union
        if int(np.sum(amodal_hole)) < 24:
            return omask, None

        full_mask = omask | amodal_hole
        bbox = _compute_tight_bbox(full_mask)
        if bbox is None:
            return omask, None
        bx, by, bw, bh = bbox
        rgb = image_rgba[:, :, :3]
        local_omask = omask[by : by + bh, bx : bx + bw]
        local_hole = amodal_hole[by : by + bh, bx : bx + bw]
        if not np.any(local_omask):
            return omask, None

        crop_rgb = np.zeros((bh, bw, 3), dtype=np.uint8)
        crop_rgb[local_omask] = rgb[by : by + bh, bx : bx + bw][local_omask]

        # Deterministik tamamlama: her bos pikseli objenin EN YAKIN kendi pikseliyle doldur.
        # Boylece low-poly yuzeyler komsu yuzeyin rengiyle uzar; siyah kenar karismaz.
        _, nearest = cv2.distanceTransformWithLabels(
            np.where(local_omask, 0, 255).astype(np.uint8),
            cv2.DIST_L2,
            5,
            labelType=cv2.DIST_LABEL_PIXEL,
        )
        src_ys, src_xs = np.where(local_omask)
        hole_ys, hole_xs = np.where(local_hole)
        pix = nearest[hole_ys, hole_xs] - 1
        valid = (pix >= 0) & (pix < len(src_ys))
        fallback_rgb = crop_rgb.copy()
        fallback_rgb[hole_ys[valid], hole_xs[valid]] = crop_rgb[
            src_ys[pix[valid]], src_xs[pix[valid]]
        ]
        if int(np.sum(local_hole)) >= 40:
            blurred = cv2.medianBlur(fallback_rgb, 5)
            fallback_rgb[local_hole] = blurred[local_hole]

        result_rgb = fallback_rgb
        hole_px = int(np.sum(local_hole))
        fg_std = float(np.std(crop_rgb[local_omask]))
        budget_ok = ai_budget is None or ai_budget.get("left", 0) > 0
        if self._proxy_client is not None and hole_px >= 500 and fg_std > 8.0 and budget_ok:
            if ai_budget is not None:
                ai_budget["left"] = ai_budget.get("left", 0) - 1
            crop_rgba_in = np.dstack([crop_rgb, np.where(local_omask, 255, 0).astype(np.uint8)])
            buf = io.BytesIO()
            Image.fromarray(crop_rgba_in, mode="RGBA").save(buf, format="PNG")
            try:
                gen_res = await asyncio.wait_for(
                    self._proxy_client.generate_image(
                        "This is a single isolated graphic object with a missing region that was "
                        "hidden behind another object. Reconstruct ONLY the missing part so the "
                        "object looks complete, continuing its exact existing colors, flat "
                        "facets, edges and shading style. Do not add new objects, text or "
                        "details. Keep the same size.",
                        input_images=[(buf.getvalue(), "image/png")],
                    ),
                    timeout=30.0,
                )
                with Image.open(io.BytesIO(gen_res.image_bytes)) as ai_img:
                    ai_rgb = np.array(ai_img.convert("RGB"), dtype=np.uint8)
                if ai_rgb.shape[:2] != (bh, bw):
                    ai_rgb = cv2.resize(ai_rgb, (bw, bh), interpolation=cv2.INTER_LINEAR)
                # Dogrulama: AI dolgusu objenin renk dagilimiyla uyusmuyorsa reddet
                lab_ai = cv2.cvtColor(ai_rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
                lab_fb = cv2.cvtColor(fallback_rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
                diff = float(
                    np.linalg.norm(
                        lab_ai[local_hole].mean(axis=0) - lab_fb[local_hole].mean(axis=0)
                    )
                )
                if diff <= 30.0:
                    result_rgb = fallback_rgb.copy()
                    result_rgb[local_hole] = ai_rgb[local_hole]
            except (ProviderError, TimeoutError, OSError, ValueError):
                result_rgb = fallback_rgb

        override_rgba = np.zeros((img_h, img_w, 4), dtype=np.uint8)
        override_rgba[by : by + bh, bx : bx + bw, :3] = result_rgb
        override_rgba[full_mask, 3] = 255
        return full_mask, override_rgba

    @staticmethod
    def _build_spotless_backing_plate(
        image_rgba: np.ndarray,
        fg_mask: np.ndarray,
        plate_obj: dict[str, Any],
        other_objs: list[dict[str, Any]],
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray | None, str]:
        """Zemin rozet plakasini hayalet iz olmadan duz poligon + saf renkle tamamlar."""
        img_h, img_w = image_rgba.shape[:2]
        rgb = image_rgba[:, :, :3]
        lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)

        bx, by, bw, bh = plate_obj["bbox"]
        box_mask = np.zeros((img_h, img_w), dtype=bool)
        box_mask[by : by + bh, bx : bx + bw] = True

        # Plaka rengini pozitif noktalardan ve ic objelerin disindaki kenar bolgesinden ornekle
        inner_excl = np.zeros((img_h, img_w), dtype=bool)
        for other in other_objs:
            if other.get("kind") in ("graphic_object", "sub_part"):
                ox, oy, ow, oh = other["bbox"]
                ix1 = ox + int(ow * 0.15)
                iy1 = oy + int(oh * 0.15)
                ix2 = max(ix1 + 1, ox + int(ow * 0.85))
                iy2 = max(iy1 + 1, oy + int(oh * 0.85))
                inner_excl[iy1:iy2, ix1:ix2] = True

        sample_rgbs: list[np.ndarray] = []
        sample_labs: list[np.ndarray] = []
        for px, py in plate_obj.get("positive_points_xy") or []:
            ix = max(0, min(img_w - 1, int(round(px))))
            iy = max(0, min(img_h - 1, int(round(py))))
            y1, y2 = max(0, iy - 3), min(img_h, iy + 4)
            x1, x2 = max(0, ix - 3), min(img_w, ix + 4)
            patch_fg = fg_mask[y1:y2, x1:x2]
            if np.any(patch_fg):
                sample_rgbs.append(rgb[y1:y2, x1:x2][patch_fg])
                sample_labs.append(lab[y1:y2, x1:x2][patch_fg])

        margin_fg = fg_mask & box_mask & (~inner_excl)
        if np.any(margin_fg):
            m_labs = lab[margin_fg]
            m_rgbs = rgb[margin_fg]
            darkest_thresh = float(np.percentile(m_labs[:, 0], 35)) + 6.0
            dark_sel = m_labs[:, 0] <= max(46.0, darkest_thresh)
            if np.any(dark_sel):
                sample_rgbs.append(m_rgbs[dark_sel])
                sample_labs.append(m_labs[dark_sel])

        if sample_labs:
            all_labs = np.concatenate(sample_labs, axis=0)
            all_rgbs = np.concatenate(sample_rgbs, axis=0)
            med_lab = np.median(all_labs, axis=0)
            med_rgb = np.median(all_rgbs, axis=0).astype(np.uint8)
        else:
            cand = fg_mask & box_mask
            med_lab = np.median(lab[cand], axis=0) if np.any(cand) else np.array([15, 130, 130])
            med_rgb = (
                np.median(rgb[cand], axis=0).astype(np.uint8)
                if np.any(cand)
                else np.array([36, 22, 13], dtype=np.uint8)
            )

        plate_dist = np.linalg.norm(lab - med_lab, axis=2)
        plate_color_mask = fg_mask & box_mask & (plate_dist < 22.0)

        plate_u8 = np.where(plate_color_mask, 255, 0).astype(np.uint8)
        cnts, _ = cv2.findContours(plate_u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if cnts:
            lc = max(cnts, key=cv2.contourArea)
            hull = cv2.convexHull(lc)
            peri = cv2.arcLength(hull, True)
            poly = cv2.approxPolyDP(hull, max(2.0, 0.02 * peri), True).reshape(-1, 2)
        else:
            poly = np.array(
                [[bx, by], [bx + bw, by], [bx + bw, by + bh], [bx, by + bh]],
                dtype=np.int32,
            )

        filled_mask_u8 = np.zeros((img_h, img_w), dtype=np.uint8)
        cv2.drawContours(filled_mask_u8, [poly], -1, 255, thickness=-1)
        filled_mask = filled_mask_u8 > 0

        # Saf tekduze renkle hayaletsiz tam dolgu plaka RGBA uret
        override_rgba = np.zeros((img_h, img_w, 4), dtype=np.uint8)
        override_rgba[filled_mask, :3] = med_rgb
        override_rgba[filled_mask, 3] = 255
        plate_hex = f"#{int(med_rgb[0]):02X}{int(med_rgb[1]):02X}{int(med_rgb[2]):02X}"

        tight = _compute_tight_bbox(filled_mask) or (bx, by, bw, bh)
        local_poly = poly.astype(np.float32) - np.array([tight[0], tight[1]], dtype=np.float32)
        return filled_mask, plate_color_mask, override_rgba, local_poly, plate_hex

    def _object_sam_logits(
        self,
        segmenter: Sam2OnnxSegmenter,
        encoded_sam: Sam2EncodedImage | None,
        rgb: np.ndarray,
        fg_mask: np.ndarray,
        obj: dict[str, Any],
        prompt: dict[str, Any],
        plate_inner_eroded: np.ndarray,
        prev_logits: np.ndarray | None = None,
    ) -> np.ndarray:
        """Tek obje icin kutu disi bastirilmis piksel basina SAM guven haritasi uretir."""
        img_h, img_w = rgb.shape[:2]
        x1, y1, x2, y2 = prompt["box"]
        box_mask = np.zeros((img_h, img_w), dtype=bool)
        box_mask[y1:y2, x1:x2] = True
        kind = obj["kind"]

        if kind == "text_block":
            return np.where(box_mask & fg_mask, 4.0, -20.0).astype(np.float32)

        if encoded_sam is not None:
            logits, _ = segmenter.predict_logits(
                encoded_sam,
                box_xyxy=(x1, y1, x2, y2),
                positive_points_xy=prompt["pos"],
                negative_points_xy=prompt["neg"][:12],
                prev_logits=prev_logits,
            )
        else:
            fb_mask = fallback_box_grabcut_mask(
                rgb,
                fg_mask,
                (x1, y1, x2, y2),
                positive_points_xy=prompt["pos"],
                negative_points_xy=prompt["neg"][:12],
            )
            logits = np.where(fb_mask, 4.0, -20.0).astype(np.float32)

        logits = np.where(box_mask & fg_mask, logits, -20.0).astype(np.float32)
        if kind == "hollow_frame" and np.any(plate_inner_eroded):
            logits[plate_inner_eroded] = -20.0
        return logits

    def _resolve_pixel_ownership(
        self,
        objects: list[dict[str, Any]],
        logits_map: dict[str, np.ndarray],
        fg_mask: np.ndarray,
        plate_filled_union: np.ndarray,
        plate_color_union: np.ndarray | None = None,
    ) -> tuple[dict[str, np.ndarray], np.ndarray, dict[str, np.ndarray]]:
        """Pikselleri SAM guven skoruna gore objelere dagitir; plaka rengine gore silmez."""
        img_h, img_w = fg_mask.shape[:2]
        if plate_color_union is None:
            plate_color_union = np.zeros((img_h, img_w), dtype=bool)
        ids = [o["id"] for o in objects if o["id"] in logits_map]
        if not ids:
            return {}, np.zeros((img_h, img_w), dtype=bool), {}
        obj_by_id = {o["id"]: o for o in objects}

        any_positive = np.zeros((img_h, img_w), dtype=bool)
        for oid in ids:
            if obj_by_id[oid]["kind"] != "hollow_frame":
                any_positive |= logits_map[oid] > 0.0

        scores = np.full((len(ids), img_h, img_w), -1e4, dtype=np.float32)
        for idx, oid in enumerate(ids):
            obj = obj_by_id[oid]
            sc = logits_map[oid].copy()
            sc += 0.02 * float(obj.get("z_order") or 0)
            if obj["kind"] == "hollow_frame":
                # Cerceve, ic objelerin pozitif oldugu yerde onlara yol verir
                sc = np.where(any_positive, sc - 12.0, sc)
            if obj["kind"] == "sub_part" and obj.get("parent_id") in obj_by_id:
                # Alt parca (goz) kendi maskesinde ebeveyninden once gelir
                sc = np.where(sc > 0.0, sc + 50.0, sc)
            scores[idx] = sc

        best_idx = np.argmax(scores, axis=0)
        best_val = np.max(scores, axis=0)
        # Plaka rengindeki pikseller yalnizca SAM cok eminse (obje ici koyu golge) objeye gecer;
        # SAM kenar halesindeki zayif pozitif plaka pikselleri plakada kalir.
        owned = fg_mask & (best_val > 0.0) & ~(plate_color_union & (best_val < 1.5))
        owner_map = np.where(owned, best_idx + 1, 0).astype(np.int32)

        # Kucuk kopuk parcalari serbest birak ve komsu baska objeye ver (piksel kaybi olmadan)
        for idx, oid in enumerate(ids, start=1):
            obj = obj_by_id[oid]
            if obj["kind"] == "text_block":
                continue
            omask = owner_map == idx
            area_total = int(np.sum(omask))
            if area_total < 8:
                continue
            num_cc, cc_map, stats, _ = cv2.connectedComponentsWithStats(
                np.where(omask, 255, 0).astype(np.uint8), connectivity=8
            )
            if num_cc <= 2:
                continue
            main_cid = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
            min_keep = (
                10**9 if obj["kind"] == "sub_part" else max(24, int(0.012 * area_total))
            )
            for cid in range(1, num_cc):
                if cid == main_cid or int(stats[cid, cv2.CC_STAT_AREA]) >= min_keep:
                    continue
                comp = cc_map == cid
                ring = (
                    cv2.dilate(
                        np.where(comp, 255, 0).astype(np.uint8),
                        np.ones((7, 7), dtype=np.uint8),
                    )
                    > 0
                ) & (~comp)
                neighbor_owners = owner_map[ring]
                neighbor_owners = neighbor_owners[
                    (neighbor_owners > 0) & (neighbor_owners != idx)
                ]
                if neighbor_owners.size:
                    owner_map[comp] = int(np.bincount(neighbor_owners).argmax())
                else:
                    owner_map[comp] = 0

        # Sahipsiz pikseller: 6px icindeki obje konturuna bagla, kalanlar plaka veya yetim
        unowned = fg_mask & (owner_map == 0) & (~plate_color_union)
        if np.any(unowned) and np.any(owner_map > 0):
            dist, nearest = cv2.distanceTransformWithLabels(
                np.where(owner_map > 0, 0, 255).astype(np.uint8),
                cv2.DIST_L2,
                5,
                labelType=cv2.DIST_LABEL_PIXEL,
            )
            seed_ys, seed_xs = np.where(owner_map > 0)
            seed_owner = owner_map[seed_ys, seed_xs]
            uys, uxs = np.where(unowned & (dist <= 6.0))
            if len(uys):
                pix = nearest[uys, uxs] - 1
                valid = (pix >= 0) & (pix < len(seed_owner))
                owner_map[uys[valid], uxs[valid]] = seed_owner[pix[valid]]

        resolved: dict[str, np.ndarray] = {}
        for idx, oid in enumerate(ids, start=1):
            m = owner_map == idx
            if np.any(m):
                resolved[oid] = m

        orphan = fg_mask & (owner_map == 0) & (~plate_filled_union)

        holes: dict[str, np.ndarray] = {}
        for oid, m in resolved.items():
            obj = obj_by_id[oid]
            pid = obj.get("parent_id")
            if obj["kind"] == "sub_part" and pid and pid in resolved:
                holes[pid] = m if pid not in holes else (holes[pid] | m)
        return resolved, orphan, holes

    @staticmethod
    def _deterministic_quality_issues(
        objects: list[dict[str, Any]],
        resolved: dict[str, np.ndarray],
        orphan: np.ndarray,
        fg_mask: np.ndarray,
    ) -> list[dict[str, Any]]:
        """Yetim piksel kumelerini ve baska objenin kutusuna tasan parcalari tespit eder."""
        issues: list[dict[str, Any]] = []
        fg_count = max(1, int(np.sum(fg_mask)))
        obj_by_id = {o["id"]: o for o in objects}

        if np.any(orphan):
            num_cc, cc_map, stats, cents = cv2.connectedComponentsWithStats(
                np.where(orphan, 255, 0).astype(np.uint8), connectivity=8
            )
            min_area = max(20, int(0.0015 * fg_count))
            for cid in range(1, num_cc):
                if int(stats[cid, cv2.CC_STAT_AREA]) < min_area:
                    continue
                cx, cy = float(cents[cid][0]), float(cents[cid][1])
                best_oid = None
                best_area = 10**12
                for o in objects:
                    if o["kind"] in ("backing_plate", "hollow_frame", "text_block"):
                        continue
                    bx, by, bw, bh = o["bbox"]
                    if bx - 6 <= cx <= bx + bw + 6 and by - 6 <= cy <= by + bh + 6:
                        if bw * bh < best_area:
                            best_area = bw * bh
                            best_oid = o["id"]
                if best_oid:
                    comp = cc_map == cid
                    ys, xs = np.where(comp)
                    mid = len(ys) // 2
                    issues.append(
                        {
                            "layer_id": best_oid,
                            "problem": "missing_part",
                            "source": "metric",
                            "add_points": [[float(xs[mid]), float(ys[mid])]],
                            "remove_points": [],
                            "note": f"{int(stats[cid, cv2.CC_STAT_AREA])} piksel sahipsiz",
                        }
                    )

        for oid, m in resolved.items():
            obj = obj_by_id.get(oid)
            if obj is None or obj["kind"] in ("text_block", "hollow_frame"):
                continue
            bx, by, bw, bh = obj["bbox"]
            ys, xs = np.where(m)
            if not len(ys):
                continue
            outside = (xs < bx - 8) | (xs > bx + bw + 8) | (ys < by - 8) | (ys > by + bh + 8)
            if int(np.sum(outside)) >= max(20, int(0.05 * len(ys))):
                oi = int(np.argmax(outside))
                issues.append(
                    {
                        "layer_id": oid,
                        "problem": "extra_part",
                        "source": "metric",
                        "add_points": [],
                        "remove_points": [[float(xs[oi]), float(ys[oi])]],
                        "note": "Obje kendi kutusunun disina tasiyor",
                    }
                )
        return issues

    async def _vlm_quality_issues(
        self,
        image_rgba: np.ndarray,
        objects: list[dict[str, Any]],
        resolved: dict[str, np.ndarray],
    ) -> tuple[list[dict[str, Any]], str | None]:
        """Ayrilan katmanlari VLM'e gosterip eksik/fazla parca listesi ister."""
        if self._proxy_client is None or not resolved:
            return [], None
        img_h, img_w = image_rgba.shape[:2]
        rgb = image_rgba[:, :, :3]
        order = [o for o in objects if o["id"] in resolved]
        thumb = 140
        cols = min(4, max(1, len(order)))
        rows = (len(order) + cols - 1) // cols
        sheet = np.full((rows * (thumb + 24), cols * thumb, 3), (200, 204, 212), dtype=np.uint8)
        for i, obj in enumerate(order):
            m = resolved[obj["id"]]
            bb = _compute_tight_bbox(m)
            if bb is None:
                continue
            bx, by, bw, bh = bb
            tile = np.full((bh, bw, 3), (200, 204, 212), dtype=np.uint8)
            lm = m[by : by + bh, bx : bx + bw]
            tile[lm] = rgb[by : by + bh, bx : bx + bw][lm]
            sc = min(thumb / max(1, bw), thumb / max(1, bh))
            tw, th = max(1, int(bw * sc)), max(1, int(bh * sc))
            tile = cv2.resize(tile, (tw, th), interpolation=cv2.INTER_AREA)
            r, c = divmod(i, cols)
            oy, ox = r * (thumb + 24) + 24, c * thumb
            sheet[oy : oy + th, ox : ox + tw] = tile
            cv2.putText(
                sheet, str(i + 1), (ox + 4, oy - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 2
            )

        def _jpg_b64(arr: np.ndarray) -> str:
            buf = io.BytesIO()
            Image.fromarray(arr, mode="RGB").save(buf, format="JPEG", quality=85)
            return base64.b64encode(buf.getvalue()).decode("ascii")

        preview = rgb
        if max(img_h, img_w) > 768:
            s = 768.0 / max(img_h, img_w)
            preview = cv2.resize(
                rgb, (int(img_w * s), int(img_h * s)), interpolation=cv2.INTER_AREA
            )

        listing = "\n".join(f"{i + 1}. {o['label']} ({o['kind']})" for i, o in enumerate(order))
        prompt = (
            "1. gorsel orijinal resim, 2. gorsel bu resimden ayrilan katmanlar (numarali). "
            "Her katmani orijinalle karsilastir. Bir katmanda eksik parca (orn. bukalemunun "
            "bacagi baska katmana gitmis) veya baska objeye ait fazla parca varsa raporla. "
            "Noktalari ORIJINAL resim uzerinde 0..1000 olcekli [y, x] olarak ver.\n"
            f"Katmanlar:\n{listing}\n"
            'SADECE JSON: {"issues": [{"layer_index": 1, "problem": "missing_part|extra_part", '
            '"add_points": [[y, x]], "remove_points": [[y, x]], "note": "kisa aciklama"}]} '
            'Sorun yoksa {"issues": []} dondur.'
        )
        settings = get_settings()
        try:
            completion = await asyncio.wait_for(
                self._proxy_client.chat_completions(
                    [
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": prompt},
                                {
                                    "type": "image_url",
                                    "image_url": {
                                        "url": f"data:image/jpeg;base64,{_jpg_b64(preview)}"
                                    },
                                },
                                {
                                    "type": "image_url",
                                    "image_url": {
                                        "url": f"data:image/jpeg;base64,{_jpg_b64(sheet)}"
                                    },
                                },
                            ],
                        }
                    ],
                    model=settings.antigravity_fast_model,
                ),
                timeout=20.0,
            )
        except (ProviderError, TimeoutError, ValueError, TypeError):
            return [], None

        choices = completion.get("choices") or []
        content = ""
        if choices and isinstance(choices[0], dict):
            content = str(choices[0].get("message", {}).get("content") or "")
        match = re.search(r"\{[\s\S]*\}", content)
        if not match:
            return [], settings.antigravity_fast_model
        try:
            parsed = json.loads(match.group(0))
        except ValueError:
            return [], settings.antigravity_fast_model
        raw_issues = parsed.get("issues") if isinstance(parsed, dict) else None
        if not isinstance(raw_issues, list):
            return [], settings.antigravity_fast_model

        def _to_xy(pts: Any) -> list[list[float]]:
            out: list[list[float]] = []
            if not isinstance(pts, list):
                return out
            for p in pts[:4]:
                if isinstance(p, (list, tuple)) and len(p) >= 2:
                    try:
                        yv, xv = float(p[0]), float(p[1])
                    except (TypeError, ValueError):
                        continue
                    out.append([xv / 1000.0 * img_w, yv / 1000.0 * img_h])
            return out

        issues: list[dict[str, Any]] = []
        for it in raw_issues[:8]:
            if not isinstance(it, dict):
                continue
            try:
                li = int(it.get("layer_index", 0)) - 1
            except (TypeError, ValueError):
                continue
            if not (0 <= li < len(order)):
                continue
            add_pts = _to_xy(it.get("add_points"))
            rem_pts = _to_xy(it.get("remove_points"))
            if not add_pts and not rem_pts:
                continue
            issues.append(
                {
                    "layer_id": order[li]["id"],
                    "problem": str(it.get("problem") or "missing_part"),
                    "source": "vlm",
                    "add_points": add_pts,
                    "remove_points": rem_pts,
                    "note": str(it.get("note") or "")[:200],
                }
            )
        return issues, settings.antigravity_fast_model

    async def decompose_semantic_objects(
        self,
        image_rgba: np.ndarray,
        *,
        planned_objects: list[dict[str, Any]] | None = None,
        vectorize: bool = False,
    ) -> dict[str, Any]:
        """VLM + SAM 2.1 ONNX + VTracer ile obje/parca bazli ve hayaletsiz ayristirma yapar."""
        img_h, img_w = image_rgba.shape[:2]
        rgb = image_rgba[:, :, :3]

        if planned_objects is not None:
            from api.vision.vlm_object_planner import strip_opaque_outer_canvas

            fg_mask = strip_opaque_outer_canvas(image_rgba)
            objects = normalize_planned_objects(planned_objects, img_w, img_h, fg_mask)
            planner_model = "user-selected-objects"
        else:
            plan_res = await plan_semantic_objects(image_rgba, self._proxy_client)
            objects = plan_res["objects"]
            planner_model = str(plan_res.get("modelUsed") or "deterministic-fallback")
            fg_mask = plan_res["fg_mask"]

        if not objects:
            return {"layers": [], "planner_model": planner_model, "sam2_used": False}

        # 1. Backing plate varsa tespit et ve hayaletsiz duz zemin + saf plaka maskesi olustur
        plate_objs = [o for o in objects if o.get("kind") == "backing_plate"]
        non_plate_objs = [o for o in objects if o.get("kind") != "backing_plate"]

        plate_color_union = np.zeros((img_h, img_w), dtype=bool)
        plate_inner_filled = np.zeros((img_h, img_w), dtype=bool)
        prepared_layers: list[dict[str, Any]] = []

        for p_obj in plate_objs:
            filled_m, p_color_m, over_rgba, local_poly, p_hex = self._build_spotless_backing_plate(
                image_rgba, fg_mask, p_obj, non_plate_objs
            )
            plate_color_union |= p_color_m
            plate_inner_filled |= filled_m
            pbbox = _compute_tight_bbox(filled_m) or tuple(p_obj["bbox"])
            prepared_layers.append(
                {
                    "id": p_obj["id"],
                    "kind": "backing_plate",
                    "type": "vector" if vectorize else "foreground_object",
                    "label": p_obj["label"],
                    "semanticRole": "backing_plate",
                    "bbox": tuple(int(v) for v in pbbox),
                    "area": int(np.sum(filled_m)),
                    "mask": filled_m,
                    "override_rgba": over_rgba,
                    "local_poly": local_poly,
                    "fillHex": p_hex,
                    "explicit_z": int(p_obj.get("z_order") or 1),
                    "parent_id": None,
                }
            )

        # 2. SAM 2.1 ONNX ile her on-plan obje icin piksel basina guven haritasi uret
        segmenter = self._segmenter or get_sam2_segmenter()
        encoded_sam: Sam2EncodedImage | None = None
        if non_plate_objs:
            encoded_sam = segmenter.encode_rgb(rgb)
        sam2_used = encoded_sam is not None

        plate_inner_eroded = np.zeros((img_h, img_w), dtype=bool)
        if np.any(plate_inner_filled):
            plate_inner_eroded = (
                cv2.erode(
                    np.where(plate_inner_filled, 255, 0).astype(np.uint8),
                    np.ones((5, 5), dtype=np.uint8),
                )
                > 0
            )

        prompts: dict[str, dict[str, Any]] = {}
        logits_map: dict[str, np.ndarray] = {}
        for obj in non_plate_objs:
            oid = obj["id"]
            kind = obj["kind"]
            bx, by, bw, bh = obj["bbox"]
            pad = 6 if kind != "text_block" else 2
            x1 = max(0, bx - pad)
            y1 = max(0, by - pad)
            x2 = min(img_w, bx + bw + pad)
            y2 = min(img_h, by + bh + pad)

            pos_pts = [(float(p[0]), float(p[1])) for p in obj.get("positive_points_xy") or []]
            neg_pts: list[tuple[float, float]] = []
            parent_id = obj.get("parent_id")
            for other in non_plate_objs:
                if other["id"] in (oid, parent_id) or other.get("parent_id") == oid:
                    continue
                if other["kind"] == "hollow_frame" and kind != "hollow_frame":
                    continue
                for op in other.get("positive_points_xy") or []:
                    if x1 <= op[0] <= x2 and y1 <= op[1] <= y2 and all(
                        ((op[0] - pp[0]) ** 2 + (op[1] - pp[1]) ** 2) >= 64.0 for pp in pos_pts
                    ):
                        neg_pts.append((float(op[0]), float(op[1])))
            if kind == "hollow_frame":
                neg_pts.append((x1 + (x2 - x1) / 2.0, y1 + (y2 - y1) / 2.0))

            prompts[oid] = {"box": (x1, y1, x2, y2), "pos": pos_pts, "neg": neg_pts}
            logits_map[oid] = self._object_sam_logits(
                segmenter, encoded_sam, rgb, fg_mask, obj, prompts[oid], plate_inner_eroded
            )

        resolved_masks, orphan_mask, parent_inpaint_holes = self._resolve_pixel_ownership(
            non_plate_objs, logits_map, fg_mask, plate_inner_filled, plate_color_union
        )

        # 3. Kalite kontrolu + hedefli onarim dongusu (olcum + VLM elestirmeni, en fazla 2 tur)
        quality_report: dict[str, Any] = {
            "rounds": 0,
            "issues_found": [],
            "repaired_layers": [],
            "remaining_issues": [],
            "critic_model": None,
        }
        obj_lookup = {o["id"]: o for o in non_plate_objs}
        prev_vlm_flagged = False
        for round_idx in range(2):
            issues = self._deterministic_quality_issues(
                non_plate_objs, resolved_masks, orphan_mask, fg_mask
            )
            if round_idx == 0 or prev_vlm_flagged:
                vlm_issues, critic_model = await self._vlm_quality_issues(
                    image_rgba, non_plate_objs, resolved_masks
                )
                prev_vlm_flagged = bool(vlm_issues)
                if critic_model:
                    quality_report["critic_model"] = critic_model
                issues.extend(vlm_issues)
            if not issues:
                break
            quality_report["rounds"] = round_idx + 1
            quality_report["issues_found"].extend(
                {k: v for k, v in it.items() if k in ("layer_id", "problem", "source", "note")}
                for it in issues
            )
            repaired_now: set[str] = set()
            for it in issues:
                lid = it["layer_id"]
                if lid not in obj_lookup or lid not in prompts or len(repaired_now) >= 4:
                    continue
                pr = prompts[lid]
                x1, y1, x2, y2 = pr["box"]
                for px, py in it.get("add_points") or []:
                    pr["pos"].append((float(px), float(py)))
                    x1, y1 = min(x1, int(px) - 4), min(y1, int(py) - 4)
                    x2, y2 = max(x2, int(px) + 4), max(y2, int(py) + 4)
                for px, py in it.get("remove_points") or []:
                    pr["neg"].append((float(px), float(py)))
                pr["box"] = (max(0, x1), max(0, y1), min(img_w, x2), min(img_h, y2))
                repaired_now.add(lid)
            if not repaired_now:
                quality_report["remaining_issues"] = quality_report["issues_found"][-len(issues) :]
                break
            for lid in repaired_now:
                logits_map[lid] = self._object_sam_logits(
                    segmenter,
                    encoded_sam,
                    rgb,
                    fg_mask,
                    obj_lookup[lid],
                    prompts[lid],
                    plate_inner_eroded,
                    prev_logits=logits_map.get(lid),
                )
            resolved_masks, orphan_mask, parent_inpaint_holes = self._resolve_pixel_ownership(
                non_plate_objs, logits_map, fg_mask, plate_inner_filled, plate_color_union
            )
            quality_report["repaired_layers"].extend(sorted(repaired_now))
        else:
            final_issues = self._deterministic_quality_issues(
                non_plate_objs, resolved_masks, orphan_mask, fg_mask
            )
            quality_report["remaining_issues"] = [
                {k: v for k, v in it.items() if k in ("layer_id", "problem", "source", "note")}
                for it in final_issues
            ]
        quality_report["orphan_ratio"] = round(
            float(np.sum(orphan_mask)) / max(1.0, float(np.sum(fg_mask))), 4
        )
        amodal_ai_budget = {"left": 1}

        for obj in non_plate_objs:
            oid = obj["id"]
            omask = resolved_masks.get(oid)
            if omask is None or int(np.sum(omask)) < 6:
                continue
            bbox = _compute_tight_bbox(omask)
            if bbox is None:
                continue
            bx, by, bw, bh = bbox

            hole_mask = parent_inpaint_holes.get(oid)
            item_override: np.ndarray | None = None
            fill_hint = "subpart_inpaint"
            if hole_mask is not None and np.any(hole_mask):
                # Goz cikarilinca etrafindaki ince koyu halka izini de ebeveyn rengiyle tamamla
                dilated_hole = (
                    cv2.dilate(
                        np.where(hole_mask, 255, 0).astype(np.uint8),
                        np.ones((3, 3), dtype=np.uint8),
                    )
                    > 0
                ) & (omask | hole_mask)
                full_parent_mask = omask | dilated_hole
                pbbox = _compute_tight_bbox(full_parent_mask) or bbox
                bx, by, bw, bh = pbbox
                omask = full_parent_mask
                inpaint_u8 = np.where(
                    dilated_hole[by : by + bh, bx : bx + bw],
                    255,
                    0,
                ).astype(np.uint8)
                src_crop_rgb = rgb[by : by + bh, bx : bx + bw].copy()
                if np.any(inpaint_u8):
                    bgr_in = cv2.cvtColor(src_crop_rgb, cv2.COLOR_RGB2BGR)
                    bgr_out = cv2.inpaint(bgr_in, inpaint_u8, 5, cv2.INPAINT_TELEA)
                    src_crop_rgb = cv2.cvtColor(bgr_out, cv2.COLOR_BGR2RGB)
                item_override = np.zeros((img_h, img_w, 4), dtype=np.uint8)
                item_override[by : by + bh, bx : bx + bw, :3] = src_crop_rgb
                item_override[omask, 3] = 255
            elif obj.get("kind") in ("graphic_object", "sub_part"):
                # Ustteki katmanlarin kapattigi eksik kismi (orn. masa arkasi) amodal tamamla
                obj_z = int(obj.get("z_order") or 0)
                occluder_union = np.zeros((img_h, img_w), dtype=bool)
                for upper_o in non_plate_objs:
                    uid = upper_o["id"]
                    if uid == oid or upper_o.get("kind") in ("hollow_frame", "text_block"):
                        continue
                    if int(upper_o.get("z_order") or 0) > obj_z and uid in resolved_masks:
                        occluder_union |= resolved_masks[uid]
                if np.any(occluder_union):
                    omask, item_override = await self._amodal_complete_occluded_object(
                        image_rgba, omask, occluder_union, ai_budget=amodal_ai_budget
                    )
                    fill_hint = "amodal_complete"
                    if item_override is not None:
                        nbbox = _compute_tight_bbox(omask)
                        if nbbox is not None:
                            bx, by, bw, bh = nbbox

            role_map = {
                "hollow_frame": "outer_frame",
                "text_block": "typography",
                "sub_part": "sub_part",
                "graphic_object": "subject",
            }
            fill_hex = _rgb_median_hex(rgb[omask])
            prepared_layers.append(
                {
                    "id": oid,
                    "kind": obj["kind"],
                    "type": "vector" if vectorize else "foreground_object",
                    "label": obj["label"],
                    "semanticRole": role_map.get(obj["kind"], "subject"),
                    "bbox": (bx, by, bw, bh),
                    "area": int(np.sum(omask)),
                    "mask": omask,
                    "override_rgba": item_override,
                    "fill_hint": fill_hint,
                    "fillHex": fill_hex,
                    "explicit_z": int(obj.get("z_order") or 5),
                    "parent_id": obj.get("parent_id"),
                }
            )

        prepared_layers.sort(key=lambda item: int(item.get("explicit_z") or 0))

        # 4. Cikti RGBA & Cok Renkli VTracer SVG olustur
        bg_rgba = np.dstack(
            [
                np.where(fg_mask[:, :, None], np.array([18, 22, 30], dtype=np.uint8), rgb),
                np.full((img_h, img_w), 255, dtype=np.uint8),
            ]
        )
        background_rgba_b64 = encode_rgba_to_png_b64(bg_rgba)

        layers_out: list[dict[str, Any]] = []
        for idx, item in enumerate(prepared_layers, start=1):
            bx, by, bw, bh = item["bbox"]
            over_rgba = item.get("override_rgba")
            if isinstance(over_rgba, np.ndarray) and over_rgba.shape[:2] == (img_h, img_w):
                crop_rgba = over_rgba[by : by + bh, bx : bx + bw].copy()
                fill_method = (
                    "backing_plate_complete"
                    if item["kind"] == "backing_plate"
                    else str(item.get("fill_hint") or "subpart_inpaint")
                )
            else:
                omask = item["mask"]
                crop_m = omask[by : by + bh, bx : bx + bw]
                src_crop = image_rgba[by : by + bh, bx : bx + bw]
                crop_rgba = np.zeros((bh, bw, 4), dtype=np.uint8)
                crop_rgba[crop_m, :3] = src_crop[crop_m, :3]
                src_a = src_crop[crop_m, 3]
                crop_rgba[crop_m, 3] = np.where(src_a > 0, src_a, 255).astype(np.uint8)
                fill_method = "sam2_vector_vtracer" if vectorize else "sam2_semantic_object"

            svg_markup = ""
            resolved_fill_hex = str(item.get("fillHex") or "#E8B204")
            if vectorize:
                svg_markup, resolved_fill_hex = vectorize_rgba_object_to_svg(
                    crop_rgba,
                    kind=str(item["kind"]),
                    solid_hex=resolved_fill_hex,
                    polygon_pts=item.get("local_poly"),
                    fallback_svg_fn=_trace_mask_to_svg_markup,
                )

            layer_entry: dict[str, Any] = {
                "id": item["id"],
                "type": "vector" if (vectorize and svg_markup) else "foreground_object",
                "label": item["label"],
                "semanticRole": item["semanticRole"],
                "bbox": [bx, by, bw, bh],
                "z_index": idx,
                "fill_method": fill_method,
                "rgba_b64": encode_rgba_to_png_b64(crop_rgba),
                "fillHex": resolved_fill_hex,
                "original_pixel_preserved": fill_method == "sam2_semantic_object",
            }
            if svg_markup:
                layer_entry["svgMarkup"] = svg_markup
            layers_out.append(layer_entry)

        return {
            "layers": layers_out,
            "background_rgba_b64": background_rgba_b64,
            "background_fill_method": "semantic_plate_clean",
            "ai_called": planner_model not in ("deterministic-fallback", "empty"),
            "complexity": {"complexity_score": 0.0, "planner_model": planner_model},
            "crop_box": None,
            "z_order_source": "vlm_sam2" if sam2_used else "vlm_fallback",
            "quality_report": quality_report,
        }

    def _prepare_items(
        self,
        image_rgba: np.ndarray,
        selected_items: list[dict[str, Any] | str] | None,
    ) -> tuple[list[dict[str, Any]], bool]:
        img_h, img_w = image_rgba.shape[:2]
        alpha = image_rgba[:, :, 3]

        if not selected_items:
            return _detect_foreground_candidates(image_rgba), True

        string_filters = [s.strip().lower() for s in selected_items if isinstance(s, str)]
        dict_items = [item for item in selected_items if isinstance(item, dict)]

        if string_filters and not dict_items:
            want_vector = any(f in ("logo_vector_parts", "vector_parts") for f in string_filters)
            if want_vector or any(f in ("logo_parts", "color_parts") for f in string_filters):
                parts = split_graphic_into_sublayers(
                    image_rgba,
                    base_name="Logo",
                    vectorize=want_vector,
                )
                if parts:
                    return parts, False
            include_bg = "background" in string_filters
            fg_filters = [f for f in string_filters if f != "background"]
            if not fg_filters:
                return [], include_bg
            candidates = _detect_foreground_candidates(image_rgba)
            for idx, cand in enumerate(candidates):
                if "text" in fg_filters and len(fg_filters) == 1:
                    cand["type"] = "text"
                    cand["label"] = f"text_{idx + 1}"
            return candidates, include_bg

        extracted: list[dict[str, Any]] = []
        for idx, item in enumerate(dict_items):
            item_type = str(item.get("type") or "foreground_object")
            item_label = str(item.get("label") or f"object_{idx + 1}")
            raw_mask = item.get("mask")
            mask_b64 = item.get("maskB64") or item.get("mask_b64")
            bbox = _parse_bbox(item.get("bbox"), img_w, img_h)

            mask_bool: np.ndarray | None = None
            if isinstance(raw_mask, np.ndarray):
                if raw_mask.ndim == 3 and raw_mask.shape[2] == 1:
                    raw_mask = raw_mask[:, :, 0]
                if raw_mask.shape == (img_h, img_w):
                    mask_bool = raw_mask > 0
            elif isinstance(mask_b64, str) and mask_b64.strip():
                mask_bool = _decode_mask_b64(mask_b64, (img_h, img_w))
            elif bbox is not None:
                bx, by, bw, bh = bbox
                mask_bool = np.zeros((img_h, img_w), dtype=bool)
                sub_alpha = alpha[by : by + bh, bx : bx + bw]
                if np.any(sub_alpha == 0) and np.any(sub_alpha > 0):
                    mask_bool[by : by + bh, bx : bx + bw] = sub_alpha > 0
                else:
                    mask_bool[by : by + bh, bx : bx + bw] = True

            if mask_bool is None or not np.any(mask_bool):
                continue

            ys, xs = np.where(mask_bool)
            tight_bbox = (
                int(xs.min()),
                int(ys.min()),
                int(xs.max()) - int(xs.min()) + 1,
                int(ys.max()) - int(ys.min()) + 1,
            )
            extracted.append(
                {
                    "type": item_type,
                    "label": item_label,
                    "bbox": tight_bbox,
                    "area": int(np.sum(mask_bool)),
                    "mask": mask_bool,
                    "explicit_z": item.get("z_index", item.get("zIndex")),
                }
            )

        return extracted, True

    async def _plan_z_order(
        self,
        items: list[dict[str, Any]],
    ) -> tuple[list[dict[str, Any]], str]:
        if len(items) <= 1:
            return items, "heuristic"

        if all(item.get("explicit_z") is not None for item in items):
            ordered = sorted(items, key=lambda x: int(x["explicit_z"]))
            return ordered, "explicit"

        if self._proxy_client is not None:
            settings = get_settings()
            summary = [
                {
                    "index": idx,
                    "label": item["label"],
                    "type": item["type"],
                    "bbox": list(item["bbox"]),
                    "area": item["area"],
                }
                for idx, item in enumerate(items)
            ]
            try:
                completion = await self._proxy_client.chat_completions(
                    [
                        {"role": "system", "content": _Z_ORDER_SYSTEM_PROMPT},
                        {"role": "user", "content": json.dumps(summary, ensure_ascii=False)},
                    ],
                    model=settings.antigravity_fast_model,
                )
                order = _extract_z_order_from_completion(completion, len(items))
                if order is not None:
                    return [items[i] for i in order], "proxy_fast"
            except (ProviderError, ValueError, TypeError):
                pass

        # Sezgisel siralama: arkadaki buyuk nesneler altta, ondeki nesneler ustte
        ordered = sorted(
            items,
            key=lambda item: (item["bbox"][1] + item["bbox"][3], -item["area"]),
        )
        return ordered, "heuristic"

    async def _build_proxy_ai_fill_fn(
        self,
        source_rgb: np.ndarray,
        combined_hole_mask: np.ndarray,
    ) -> Callable[..., np.ndarray] | None:
        if self._proxy_client is None or not np.any(combined_hole_mask > 0):
            return None

        complexity = compute_hole_complexity(source_rgb, combined_hole_mask)
        if complexity["complexity_score"] < self._complexity_threshold:
            return None

        crop_box = compute_context_crop_box(combined_hole_mask, scale=1.6)
        if crop_box is None:
            return None

        x, y, w, h = crop_box
        crop_rgb = source_rgb[y : y + h, x : x + w].copy()
        crop_rgba = np.dstack(
            [
                crop_rgb,
                np.where(combined_hole_mask[y : y + h, x : x + w] > 0, 0, 255).astype(np.uint8),
            ]
        )
        buf = io.BytesIO()
        Image.fromarray(crop_rgba, mode="RGBA").save(buf, format="PNG")

        try:
            gen_res = await self._proxy_client.generate_image(
                "Seamlessly reconstruct and inpaint the transparent hole matching the "
                "surrounding background texture and lighting.",
                input_images=[(buf.getvalue(), "image/png")],
            )
            with Image.open(io.BytesIO(gen_res.image_bytes)) as out_img:
                out_rgb = np.array(out_img.convert("RGB"), dtype=np.uint8)
            if out_rgb.shape[:2] != (h, w):
                out_rgb = cv2.resize(out_rgb, (w, h), interpolation=cv2.INTER_LINEAR)

            def _proxy_crop_fill(
                _crop: np.ndarray, _mask: np.ndarray, _box: tuple[int, int, int, int]
            ) -> np.ndarray:
                return out_rgb

            return _proxy_crop_fill
        except (ProviderError, OSError, ValueError):
            return None

    @trace_call()
    async def decompose_image(
        self,
        image_rgba: np.ndarray,
        selected_items: list[dict[str, Any] | str] | None = None,
        ai_fill_fn: Callable[..., np.ndarray] | None = None,
    ) -> dict[str, Any]:
        """Goruntuyu pikseli korunan on plan katmanlari + doldurulmus arka plana ayristirir."""
        if not isinstance(image_rgba, np.ndarray):
            raise ValueError("image_rgba bir numpy.ndarray olmalidir.")
        if image_rgba.ndim != 3 or image_rgba.shape[2] != 4:
            raise ValueError(f"image_rgba H x W x 4 boyutunda olmalidir, gelen: {image_rgba.shape}")
        if image_rgba.dtype != np.uint8:
            raise ValueError(f"image_rgba uint8 tipinde olmalidir, gelen: {image_rgba.dtype}")

        img_h, img_w = image_rgba.shape[:2]
        source_rgb = image_rgba[:, :, :3].copy()

        # VLM + SAM 2.1 + VTracer anlamsal obje/parca bazli ayristirma rotasi
        str_filters = (
            [s.strip().lower() for s in selected_items if isinstance(s, str)]
            if selected_items
            else []
        )
        dict_objs = (
            [d for d in selected_items if isinstance(d, dict) and ("kind" in d or "box_2d" in d)]
            if selected_items
            else []
        )
        want_semantic = bool(dict_objs) or any(
            f in ("logo_parts", "logo_vector_parts", "ai_objects", "ai_vector_objects")
            for f in str_filters
        )
        if want_semantic:
            want_vector = any(
                f in ("logo_vector_parts", "ai_vector_objects", "vector_parts")
                for f in str_filters
            ) or any(bool(d.get("vectorize")) for d in dict_objs)
            semantic_res = await self.decompose_semantic_objects(
                image_rgba,
                planned_objects=dict_objs if dict_objs else None,
                vectorize=want_vector,
            )
            if semantic_res.get("layers"):
                return semantic_res

        items, include_bg = self._prepare_items(image_rgba, selected_items)
        ordered_items, z_order_source = await self._plan_z_order(items)

        combined_hole_mask = np.zeros((img_h, img_w), dtype=np.uint8)
        for item in ordered_items:
            combined_hole_mask[item["mask"]] = 255

        effective_ai_fill_fn = ai_fill_fn or self._ai_fill_fn
        if effective_ai_fill_fn is None:
            effective_ai_fill_fn = await self._build_proxy_ai_fill_fn(
                source_rgb, combined_hole_mask
            )

        fill_result = fill_background_hole(
            source_rgb,
            combined_hole_mask,
            threshold=self._complexity_threshold,
            ai_fill_fn=effective_ai_fill_fn,
        )

        bg_rgba = np.dstack(
            [fill_result["filled_rgb"], np.full((img_h, img_w), 255, dtype=np.uint8)]
        )
        background_rgba_b64 = encode_rgba_to_png_b64(bg_rgba)

        layers: list[dict[str, Any]] = []
        if include_bg:
            layers.append(
                {
                    "type": "background",
                    "label": "background",
                    "bbox": [0, 0, img_w, img_h],
                    "z_index": 0,
                    "fill_method": fill_result["method"],
                    "rgba_b64": background_rgba_b64,
                    "original_pixel_preserved": True,
                }
            )

        for idx, item in enumerate(ordered_items, start=1):
            x, y, w, h = item["bbox"]
            override_rgba = item.get("override_rgba")
            if isinstance(override_rgba, np.ndarray) and override_rgba.shape[:2] == (img_h, img_w):
                extracted_rgba = override_rgba[y : y + h, x : x + w].copy()
                fill_method = "backing_plate_complete"
            else:
                obj_mask = item["mask"]
                crop_mask = obj_mask[y : y + h, x : x + w]
                src_crop = image_rgba[y : y + h, x : x + w]

                # Maske icindeki RGB pikseller kaynaktan 0-fark (bit-birebir) kopyalanir
                extracted_rgba = np.zeros((h, w, 4), dtype=np.uint8)
                extracted_rgba[crop_mask, :3] = src_crop[crop_mask, :3]
                src_alpha = src_crop[crop_mask, 3]
                extracted_rgba[crop_mask, 3] = np.where(src_alpha > 0, src_alpha, 255).astype(
                    np.uint8
                )
                fill_method = "vector_trace" if item.get("type") == "vector" else "extract_exact"

            layer_out: dict[str, Any] = {
                "type": item["type"],
                "label": item["label"],
                "semanticRole": item.get("semanticRole"),
                "bbox": [x, y, w, h],
                "z_index": idx,
                "fill_method": fill_method,
                "rgba_b64": encode_rgba_to_png_b64(extracted_rgba),
                "original_pixel_preserved": fill_method == "extract_exact",
            }
            if isinstance(item.get("svgMarkup"), str) and item["svgMarkup"]:
                layer_out["svgMarkup"] = item["svgMarkup"]
            if isinstance(item.get("fillHex"), str) and item["fillHex"]:
                layer_out["fillHex"] = item["fillHex"]

            layers.append(layer_out)

        return {
            "layers": layers,
            "background_rgba_b64": background_rgba_b64,
            "background_fill_method": fill_result["method"],
            "ai_called": fill_result["ai_called"],
            "complexity": fill_result["complexity"],
            "crop_box": fill_result["crop_box"],
            "z_order_source": z_order_source,
        }
