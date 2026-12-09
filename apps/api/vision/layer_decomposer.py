"""Extract-Erase-Complete akilli katman ayristirici (T20)."""

from __future__ import annotations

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
    ) -> tuple[np.ndarray, np.ndarray | None]:
        """Ustteki obje (orn. bukalemun) kaldirilinca alttaki objenin (masa) eksigini tamamlar."""
        img_h, img_w = image_rgba.shape[:2]
        if not np.any(occluder_union):
            return omask, None

        m_u8 = np.where(omask, 255, 0).astype(np.uint8)
        cnts, _ = cv2.findContours(m_u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not cnts:
            return omask, None
        all_pts = np.vstack(cnts)
        hull = cv2.convexHull(all_pts)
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

        # Alttaki objenin aydinlik/ana yuzey rengini ornekle (koyu golgelerin bulasmasini onle)
        obj_rgbs = rgb[by : by + bh, bx : bx + bw][local_omask].astype(np.float32)
        if len(obj_rgbs) == 0:
            return omask, None

        luma = 0.299 * obj_rgbs[:, 0] + 0.587 * obj_rgbs[:, 1] + 0.114 * obj_rgbs[:, 2]
        bright_sel = luma >= float(np.percentile(luma, 45))
        surface_rgbs = obj_rgbs[bright_sel] if np.any(bright_sel) else obj_rgbs
        surface_med = np.median(surface_rgbs, axis=0).astype(np.uint8)
        rgb_std = float(np.mean(np.std(surface_rgbs, axis=0)))

        crop_rgb = np.zeros((bh, bw, 3), dtype=np.uint8)
        crop_rgb[local_omask] = rgb[by : by + bh, bx : bx + bw][local_omask]

        used_ai = False
        if self._proxy_client is not None and rgb_std >= 28.0 and int(np.sum(local_hole)) >= 120:
            # Dokulu objelerde 1.6x baglamsal AI amodal inpaint dene
            crop_rgba_in = np.dstack(
                [
                    crop_rgb,
                    np.where(local_omask, 255, 0).astype(np.uint8),
                ]
            )
            buf = io.BytesIO()
            Image.fromarray(crop_rgba_in, mode="RGBA").save(buf, format="PNG")
            try:
                gen_res = await self._proxy_client.generate_image(
                    "Complete and reconstruct ONLY the missing/occluded top surface of this "
                    "isolated graphic object seamlessly matching its exact colors, geometry, "
                    "and clean shading. Keep transparent areas outside the object clean.",
                    input_images=[(buf.getvalue(), "image/png")],
                )
                with Image.open(io.BytesIO(gen_res.image_bytes)) as ai_img:
                    ai_rgb = np.array(ai_img.convert("RGB"), dtype=np.uint8)
                if ai_rgb.shape[:2] != (bh, bw):
                    ai_rgb = cv2.resize(ai_rgb, (bw, bh), interpolation=cv2.INTER_LINEAR)
                crop_rgb[local_hole] = ai_rgb[local_hole]
                used_ai = True
            except (ProviderError, OSError, ValueError):
                used_ai = False

        if not used_ai:
            # Geometrik / duz yuzeylerde once ana yuzey rengiyle doldur, sonra kenarlari yumusat
            seed_rgb = crop_rgb.copy()
            seed_rgb[local_hole] = surface_med
            if rgb_std >= 18.0:
                # Hafif kenar harmanlama icin sinir bandinda TELEA
                edge_band = (
                    cv2.dilate(
                        np.where(local_hole, 255, 0).astype(np.uint8),
                        np.ones((3, 3), dtype=np.uint8),
                    )
                    > 0
                ) & (~local_omask)
                if np.any(edge_band):
                    bgr = cv2.cvtColor(seed_rgb, cv2.COLOR_RGB2BGR)
                    inp = cv2.inpaint(
                        bgr,
                        np.where(edge_band, 255, 0).astype(np.uint8),
                        3,
                        cv2.INPAINT_TELEA,
                    )
                    seed_rgb = cv2.cvtColor(inp, cv2.COLOR_BGR2RGB)
            crop_rgb = seed_rgb

        override_rgba = np.zeros((img_h, img_w, 4), dtype=np.uint8)
        override_rgba[by : by + bh, bx : bx + bw, :3] = crop_rgb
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

        non_plate_fg = fg_mask & (~plate_color_union)

        # 2. SAM 2.1 ONNX ile her on-plan objeyi kendi sinirlari icinde butun olarak kes
        segmenter = self._segmenter or get_sam2_segmenter()
        encoded_sam: Sam2EncodedImage | None = None
        if non_plate_objs:
            encoded_sam = segmenter.encode_rgb(rgb)
        sam2_used = encoded_sam is not None

        raw_fg_masks: dict[str, np.ndarray] = {}
        for obj in non_plate_objs:
            oid = obj["id"]
            kind = obj["kind"]
            bx, by, bw, bh = obj["bbox"]
            pad = 4 if kind != "text_block" else 2
            x1 = max(0, bx - pad)
            y1 = max(0, by - pad)
            x2 = min(img_w, bx + bw + pad)
            y2 = min(img_h, by + bh + pad)
            box_mask = np.zeros((img_h, img_w), dtype=bool)
            box_mask[y1:y2, x1:x2] = True

            if kind == "text_block":
                raw_fg_masks[oid] = non_plate_fg & box_mask
                continue

            pos_pts = [(float(p[0]), float(p[1])) for p in obj.get("positive_points_xy") or []]
            neg_pts: list[tuple[float, float]] = []

            parent_id = obj.get("parent_id")
            for other in non_plate_objs:
                if other["id"] == oid or other["id"] == parent_id:
                    continue
                if other.get("parent_id") == oid:
                    continue
                for op in other.get("positive_points_xy") or []:
                    if all(((op[0] - pp[0]) ** 2 + (op[1] - pp[1]) ** 2) >= 64.0 for pp in pos_pts):
                        neg_pts.append((float(op[0]), float(op[1])))

            if kind == "hollow_frame":
                cx_f, cy_f = x1 + (x2 - x1) / 2.0, y1 + (y2 - y1) / 2.0
                neg_pts.append((cx_f, cy_f))
            else:
                for nx, ny in (
                    (max(0, x1 - 4), max(0, y1 - 4)),
                    (min(img_w - 1, x2 + 4), min(img_h - 1, y2 + 4)),
                ):
                    if not fg_mask[ny, nx]:
                        neg_pts.append((float(nx), float(ny)))

            if encoded_sam is not None:
                pred_mask, _ = segmenter.predict_mask(
                    encoded_sam,
                    box_xyxy=(x1, y1, x2, y2),
                    positive_points_xy=pos_pts,
                    negative_points_xy=neg_pts[:10],
                )
            else:
                pred_mask = fallback_box_grabcut_mask(
                    rgb,
                    non_plate_fg if np.any(non_plate_fg) else fg_mask,
                    (x1, y1, x2, y2),
                    positive_points_xy=pos_pts,
                    negative_points_xy=neg_pts[:10],
                )

            obj_mask = pred_mask & box_mask & (non_plate_fg if kind == "hollow_frame" else fg_mask)
            if kind == "hollow_frame":
                if np.any(plate_inner_filled):
                    eroded_inner = (
                        cv2.erode(
                            np.where(plate_inner_filled, 255, 0).astype(np.uint8),
                            np.ones((5, 5), dtype=np.uint8),
                        )
                        > 0
                    )
                    obj_mask = obj_mask & (~eroded_inner)
                obj_mask = obj_mask & non_plate_fg
            else:
                # Objenin dis kenarinda plaka rengi kaldiysa temizle
                obj_mask = obj_mask & (~plate_color_union)
                cand_in_box = non_plate_fg & box_mask
                if int(np.sum(obj_mask)) < max(16, int(0.08 * int(np.sum(cand_in_box)))):
                    obj_mask = cand_in_box
                obj_mask = self._clean_isolated_speckles(
                    obj_mask,
                    kind=kind,
                    pos_pts=pos_pts,
                    shape_hint=str(obj.get("shape_hint") or "organic"),
                )

            raw_fg_masks[oid] = obj_mask

        # 3. Önden arkaya cakisma cozumleme (sub_part ustte kalir, kardes objeler cakismaz)
        ordered_fg = sorted(non_plate_objs, key=lambda o: -int(o.get("z_order") or 0))
        claimed_by_sibling = np.zeros((img_h, img_w), dtype=bool)
        resolved_masks: dict[str, np.ndarray] = {}
        parent_inpaint_holes: dict[str, np.ndarray] = {}

        for obj in ordered_fg:
            oid = obj["id"]
            kind = obj["kind"]
            m = raw_fg_masks.get(oid, np.zeros((img_h, img_w), dtype=bool)).copy()
            parent_id = obj.get("parent_id")

            m = m & (~claimed_by_sibling)
            if not np.any(m):
                continue

            if kind == "sub_part" and parent_id and parent_id in raw_fg_masks:
                existing_holes = parent_inpaint_holes.get(parent_id)
                parent_inpaint_holes[parent_id] = (
                    m if existing_holes is None else (existing_holes | m)
                )
            resolved_masks[oid] = m
            claimed_by_sibling |= m

        # Kutu icinde sahipsiz kalan kenar/kontur piksellerini en yakin objeye bagla
        if resolved_masks:
            union_claimed = np.zeros((img_h, img_w), dtype=bool)
            owner_id_map = np.zeros((img_h, img_w), dtype=np.int32)
            id_to_oid: dict[int, str] = {}
            for idx_o, obj in enumerate(non_plate_objs, start=1):
                oid = obj["id"]
                if oid not in resolved_masks or obj.get("kind") == "hollow_frame":
                    continue
                id_to_oid[idx_o] = oid
                om = resolved_masks[oid]
                owner_id_map[om] = idx_o
                union_claimed |= om

            leftover = non_plate_fg & (~union_claimed)
            box_union = np.zeros((img_h, img_w), dtype=bool)
            for obj in non_plate_objs:
                if obj["id"] in resolved_masks and obj.get("kind") != "hollow_frame":
                    bx, by, bw, bh = obj["bbox"]
                    box_union[by : by + bh, bx : bx + bw] = True
            leftover = leftover & box_union
            if np.any(leftover) and np.any(owner_id_map > 0):
                reassigned = _assign_leftover_voronoi(owner_id_map, union_claimed | leftover)
                for idx_o, oid in id_to_oid.items():
                    resolved_masks[oid] = reassigned == idx_o

        for obj in non_plate_objs:
            oid = obj["id"]
            omask = resolved_masks.get(oid)
            if omask is None or int(np.sum(omask)) < 6:
                continue
            pos_pts_obj = [
                (float(p[0]), float(p[1])) for p in obj.get("positive_points_xy") or []
            ]
            omask = self._clean_isolated_speckles(
                omask,
                kind=str(obj["kind"]),
                pos_pts=pos_pts_obj,
                shape_hint=str(obj.get("shape_hint") or "organic"),
            )
            bbox = _compute_tight_bbox(omask)
            if bbox is None:
                continue
            bx, by, bw, bh = bbox

            hole_mask = parent_inpaint_holes.get(oid)
            item_override: np.ndarray | None = None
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
            elif obj.get("kind") == "graphic_object":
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
                        image_rgba, omask, occluder_union
                    )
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
                    else "subpart_inpaint"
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
