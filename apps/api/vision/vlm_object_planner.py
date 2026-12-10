"""VLM Anlamsal Obje ve Parca Plancisi (box_2d + positive_points + z_order)."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import re
from typing import Any

import cv2
import numpy as np
from PIL import Image

from api.config import get_settings
from api.core.exceptions import ProviderError
from api.providers.antigravity_proxy import AntigravityProxyClient

_VALID_KINDS = frozenset(
    {"backing_plate", "hollow_frame", "graphic_object", "sub_part", "text_block"}
)
_VALID_SHAPE_HINTS = frozenset({"hexagon", "circle", "rect", "shield", "organic", "text"})

_PLANNER_SYSTEM_PROMPT = (
    "Sen OtoResim gorsel katman ayristirma uzmanisin (Photoshop/Illustrator katman plancisi).\n"
    "Verilen gorseldeki tum bagimsiz objeleri ve anlamli yapisal parcalari tespit et ve "
    "SADECE gecerli JSON dondur.\n\n"
    "Kurallar:\n"
    "1. AYNI OBJEYI ISIK/GOLGE RENKLERINE GORE ASLA PARCALAMA. Ornegin bir bukalemun, karakter, "
    "hayvan veya ikon uzerinde birden fazla sari/kahverengi golge tonu olsa bile TAMAMINI tek "
    "bir 'graphic_object' olarak tut.\n"
    "2. Anlamli ayrilabilir alt parcalari (orn. 'Bukalemunun Gozu', 'Masa Ust Tablasi', "
    "'Masa Sol Yan Kenari', 'Masa Sag Yan Kenari', 'M Harfi Ayaklar') 'sub_part' veya "
    "'graphic_object' olarak ayri kayit yap; bir alt parca baska bir objenin icindeyse "
    "'parent_id' alanina ust objenin 'id' degerini yaz.\n"
    "3. Dis cerceve / halka (orn. dis altigen veya cember cerceve) varsa kind='hollow_frame' "
    "ver ve 'positive_points' koordinatlarini dogrudan cerceve cizgisinin ustune (ust, sol, "
    "sag, alt noktalar) koy.\n"
    "4. Merkezdeki sembolun arkasinda kapali koyu/renkli bir rozet/altigen/kalkan zemin "
    "plakasi varsa kind='backing_plate', z_order=1 yap ve 'positive_points' noktalarini "
    "ondeki figurlerin kapatmadigi bos zemin kose/kenarlarina koy.\n"
    "5. Yazi satirlarini veya marka basligini tek tek harflere bolme; her yazi satirini/blogunu "
    "tek bir kind='text_block' (orn. 'Yazi · MASABASI') olarak isaretle.\n"
    "6. Tum koordinatlar [0..1000] normalize olcektedir: box_2d=[ymin, xmin, ymax, xmax], "
    "positive_points=[[y1, x1], [y2, x2], ...].\n\n"
    "Beklenen JSON formati:\n"
    "{\n"
    '  "objects": [\n'
    "    {\n"
    '      "id": "obj_1",\n'
    '      "label": "Turkce Nesne veya Parca Adi",\n'
    '      "kind": "backing_plate | hollow_frame | graphic_object | sub_part | text_block",\n'
    '      "shape_hint": "hexagon | circle | rect | shield | organic | text",\n'
    '      "box_2d": [ymin, xmin, ymax, xmax],\n'
    '      "positive_points": [[y, x]],\n'
    '      "parent_id": null,\n'
    '      "z_order": 1\n'
    "    }\n"
    "  ]\n"
    "}"
)


def strip_opaque_outer_canvas(image_rgba: np.ndarray) -> np.ndarray:
    """Tam opak gorselde dis kenardaki tekduze tuval arka planini cikarip on plan maskesi verir."""
    alpha = image_rgba[:, :, 3]
    alpha_fg = alpha > 12
    if float(np.mean(alpha_fg)) <= 0.96:
        return alpha_fg

    img_h, img_w = image_rgba.shape[:2]
    rgb = image_rgba[:, :, :3]
    border = np.concatenate(
        [rgb[0, :, :], rgb[-1, :, :], rgb[:, 0, :], rgb[:, -1, :]],
        axis=0,
    ).astype(np.float32)
    border_std = float(np.mean(np.std(border, axis=0)))
    if border_std >= 22.0:
        return alpha_fg

    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    border_lab = np.concatenate(
        [lab[0, :, :], lab[-1, :, :], lab[:, 0, :], lab[:, -1, :]],
        axis=0,
    )
    med_lab = np.median(border_lab, axis=0)
    dist_lab = np.linalg.norm(lab - med_lab, axis=2)
    bg_cand = (dist_lab < 14.0).astype(np.uint8)
    num_l, lmap, _, _ = cv2.connectedComponentsWithStats(bg_cand, connectivity=8)
    if num_l <= 1:
        return alpha_fg

    edge_labels: set[int] = set()
    edge_labels.update(int(v) for v in np.unique(lmap[0, :]) if v > 0)
    edge_labels.update(int(v) for v in np.unique(lmap[-1, :]) if v > 0)
    edge_labels.update(int(v) for v in np.unique(lmap[:, 0]) if v > 0)
    edge_labels.update(int(v) for v in np.unique(lmap[:, -1]) if v > 0)
    if not edge_labels:
        return alpha_fg

    outer_bg = np.isin(lmap, list(edge_labels))
    stripped = alpha_fg & (~outer_bg)
    if int(np.sum(stripped)) < max(64, int(0.03 * img_h * img_w)):
        return alpha_fg
    return stripped


def _build_vlm_preview_b64(image_rgba: np.ndarray, fg_mask: np.ndarray) -> str:
    img_h, img_w = image_rgba.shape[:2]
    rgb = image_rgba[:, :, :3].copy()
    if np.any(fg_mask):
        fg_med = float(np.median(rgb[fg_mask]))
        bg_fill = np.array([216, 220, 227], dtype=np.uint8) if fg_med < 105 else np.array(
            [24, 28, 36], dtype=np.uint8
        )
        rgb[~fg_mask] = bg_fill
    max_side = max(img_h, img_w)
    if max_side > 768:
        scale = 768.0 / float(max_side)
        rgb = cv2.resize(
            rgb,
            (max(1, int(round(img_w * scale))), max(1, int(round(img_h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    buf = io.BytesIO()
    Image.fromarray(rgb, mode="RGB").save(buf, format="JPEG", quality=85)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _extract_json_payload(content: str) -> dict[str, Any] | list[Any] | None:
    cleaned = content.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, (dict, list)):
            return parsed
    except ValueError:
        pass
    for open_ch, close_ch in (("{", "}"), ("[", "]")):
        s_idx = cleaned.find(open_ch)
        e_idx = cleaned.rfind(close_ch)
        if s_idx >= 0 and e_idx > s_idx:
            try:
                parsed = json.loads(cleaned[s_idx : e_idx + 1])
                if isinstance(parsed, (dict, list)):
                    return parsed
            except ValueError:
                continue
    return None


def _snap_point_to_fg(
    px: float,
    py: float,
    fg_mask: np.ndarray,
    radius: int = 10,
) -> tuple[float, float]:
    img_h, img_w = fg_mask.shape[:2]
    ix = max(0, min(img_w - 1, int(round(px))))
    iy = max(0, min(img_h - 1, int(round(py))))
    if fg_mask[iy, ix]:
        return (float(ix), float(iy))

    y1 = max(0, iy - radius)
    y2 = min(img_h, iy + radius + 1)
    x1 = max(0, ix - radius)
    x2 = min(img_w, ix + radius + 1)
    patch = fg_mask[y1:y2, x1:x2]
    if not np.any(patch):
        return (float(ix), float(iy))
    pys, pxs = np.where(patch)
    dists = (pys + y1 - iy) ** 2 + (pxs + x1 - ix) ** 2
    best = int(np.argmin(dists))
    return (float(pxs[best] + x1), float(pys[best] + y1))


def normalize_planned_objects(
    raw_objects: list[dict[str, Any]],
    img_w: int,
    img_h: int,
    fg_mask: np.ndarray,
) -> list[dict[str, Any]]:
    """0..1000 VLM ciktisini veya bbox sozluklerini dogrulanmis piksel nesnelerine cevirir."""
    normalized: list[dict[str, Any]] = []
    seen_sigs: set[tuple[str, int, int, int, int]] = set()

    for idx, raw in enumerate(raw_objects, start=1):
        if not isinstance(raw, dict):
            continue
        obj_id = str(raw.get("id") or f"obj_{idx}").strip()
        label = str(raw.get("label") or f"Nesne {idx}").strip()
        kind = str(raw.get("kind") or "graphic_object").strip().lower()
        if kind not in _VALID_KINDS:
            kind = "graphic_object"
        shape_hint = str(raw.get("shape_hint") or raw.get("shapeHint") or "organic").strip().lower()
        if shape_hint not in _VALID_SHAPE_HINTS:
            shape_hint = "organic"

        bbox: list[int] | None = None
        box_2d = raw.get("box_2d")
        if isinstance(box_2d, (list, tuple)) and len(box_2d) == 4:
            try:
                ymin, xmin, ymax, xmax = (float(v) for v in box_2d)
                x1 = max(0, min(img_w - 1, int(round(xmin / 1000.0 * img_w))))
                y1 = max(0, min(img_h - 1, int(round(ymin / 1000.0 * img_h))))
                x2 = max(x1 + 2, min(img_w, int(round(xmax / 1000.0 * img_w))))
                y2 = max(y1 + 2, min(img_h, int(round(ymax / 1000.0 * img_h))))
                bbox = [x1, y1, x2 - x1, y2 - y1]
            except (TypeError, ValueError):
                bbox = None
        elif isinstance(raw.get("bbox"), (list, tuple)) and len(raw["bbox"]) == 4:
            try:
                bx, by, bw, bh = (int(round(float(v))) for v in raw["bbox"])
                bx = max(0, min(img_w - 1, bx))
                by = max(0, min(img_h - 1, by))
                bw = max(2, min(img_w - bx, bw))
                bh = max(2, min(img_h - by, bh))
                bbox = [bx, by, bw, bh]
            except (TypeError, ValueError):
                bbox = None

        if bbox is None:
            continue

        sig = (label.lower(), bbox[0] // 8, bbox[1] // 8, bbox[2] // 8, bbox[3] // 8)
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)

        pos_pts_xy: list[list[float]] = []
        raw_pts = raw.get("positive_points")
        if isinstance(raw_pts, list):
            for pt in raw_pts[:6]:
                if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                    try:
                        py_norm, px_norm = float(pt[0]), float(pt[1])
                    except (TypeError, ValueError):
                        continue
                    px = px_norm / 1000.0 * img_w
                    py = py_norm / 1000.0 * img_h
                    if kind == "backing_plate":
                        pos_pts_xy.append([round(px, 1), round(py, 1)])
                    else:
                        sx, sy = _snap_point_to_fg(px, py, fg_mask)
                        pos_pts_xy.append([round(sx, 1), round(sy, 1)])
        elif isinstance(raw.get("positive_points_xy"), list):
            for pt in raw["positive_points_xy"][:6]:
                if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                    try:
                        pos_pts_xy.append([float(pt[0]), float(pt[1])])
                    except (TypeError, ValueError):
                        continue

        if not pos_pts_xy:
            cx = bbox[0] + bbox[2] / 2.0
            cy = bbox[1] + bbox[3] / 2.0
            sx, sy = _snap_point_to_fg(cx, cy, fg_mask, radius=min(20, max(bbox[2], bbox[3]) // 2))
            pos_pts_xy.append([round(sx, 1), round(sy, 1)])

        raw_z = raw.get("z_order", idx)
        try:
            z_order = int(raw_z)
        except (TypeError, ValueError):
            z_order = idx

        parent_id = raw.get("parent_id")
        if parent_id is not None:
            parent_id = str(parent_id).strip() or None

        normalized.append(
            {
                "id": obj_id,
                "label": label,
                "kind": kind,
                "shape_hint": shape_hint,
                "bbox": bbox,
                "box_2d": [
                    int(round(bbox[1] / max(1, img_h) * 1000.0)),
                    int(round(bbox[0] / max(1, img_w) * 1000.0)),
                    int(round((bbox[1] + bbox[3]) / max(1, img_h) * 1000.0)),
                    int(round((bbox[0] + bbox[2]) / max(1, img_w) * 1000.0)),
                ],
                "positive_points_xy": pos_pts_xy,
                "parent_id": parent_id,
                "z_order": z_order,
            }
        )

    normalized.sort(key=lambda o: (int(o["z_order"]), o["id"]))
    return normalized


def _fallback_plan_objects(
    image_rgba: np.ndarray,
    fg_mask: np.ndarray,
) -> list[dict[str, Any]]:
    """Proxy yokken bagli bilesen + koyu rozet + alt yazi bandindan deterministik plan uretir."""
    img_h, img_w = image_rgba.shape[:2]
    fg_count = int(np.sum(fg_mask))
    if fg_count < 16:
        return []

    rgb = image_rgba[:, :, :3]
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    fg_l = lab[:, :, 0][fg_mask]
    dark_thresh = max(32.0, float(np.percentile(fg_l, 22)) + 8.0)
    dark_mask = fg_mask & (lab[:, :, 0] <= min(52.0, dark_thresh))
    non_dark_mask = fg_mask & (~dark_mask)

    planned: list[dict[str, Any]] = []
    # 1. Kapali koyu zemin rozeti var mi?
    if int(np.sum(dark_mask)) >= max(80, int(0.15 * fg_count)) and int(np.sum(non_dark_mask)) > 24:
        dark_u8 = np.where(dark_mask, 255, 0).astype(np.uint8)
        cnts, _ = cv2.findContours(dark_u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if cnts:
            lc = max(cnts, key=cv2.contourArea)
            hull = cv2.convexHull(lc)
            hull_area = float(cv2.contourArea(hull))
            if hull_area >= 0.22 * float(fg_count):
                fp = np.zeros_like(dark_u8)
                cv2.drawContours(fp, [hull], -1, 255, thickness=-1)
                pb = fp > 0
                if float(np.sum(pb & dark_mask)) / max(1.0, hull_area) >= 0.25:
                    x, y, w, h = cv2.boundingRect(hull)
                    dys, dxs = np.where(pb & dark_mask)
                    pt = [float(dxs[0]), float(dys[0])] if len(dxs) else [x + w / 2.0, y + h / 2.0]
                    planned.append(
                        {
                            "id": "obj_backing",
                            "label": "İç Zemin Plakası",
                            "kind": "backing_plate",
                            "shape_hint": "hexagon",
                            "bbox": [int(x), int(y), int(w), int(h)],
                            "positive_points_xy": [pt],
                            "parent_id": None,
                            "z_order": 1,
                        }
                    )

    # 2. Bagli renk-bagimsiz bilesenleri cikar (alt yazi harflerini satir halinde grupla)
    nd_u8 = np.where(non_dark_mask, 255, 0).astype(np.uint8)
    num_cc, cc_map, stats, centroids = cv2.connectedComponentsWithStats(nd_u8, connectivity=8)
    min_area = max(16, int(0.001 * fg_count))
    bottom_text_boxes: list[tuple[int, int, int, int]] = []

    obj_idx = 1
    for cid in range(1, num_cc):
        area = int(stats[cid, cv2.CC_STAT_AREA])
        if area < min_area:
            continue
        x = int(stats[cid, cv2.CC_STAT_LEFT])
        y = int(stats[cid, cv2.CC_STAT_TOP])
        w = int(stats[cid, cv2.CC_STAT_WIDTH])
        h = int(stats[cid, cv2.CC_STAT_HEIGHT])
        fill_ratio = float(area) / float(max(1, w * h))
        bbox_ratio = float(w * h) / float(max(1, img_h * img_w))

        # En alt %22 bolgedeki kucuk harf bilesenlerini yazi blogunda birlestir
        if y > int(img_h * 0.72) and h < int(img_h * 0.14) and w < int(img_w * 0.16):
            bottom_text_boxes.append((x, y, x + w, y + h))
            continue

        obj_idx += 1
        kind = "hollow_frame" if (bbox_ratio > 0.38 and fill_ratio < 0.34) else "graphic_object"
        comp_mask = cc_map == cid
        cys, cxs = np.where(comp_mask)
        sample_pts = []
        if len(cxs):
            for frac in (0.15, 0.5, 0.85):
                si = min(len(cxs) - 1, int(frac * (len(cxs) - 1)))
                sample_pts.append([float(cxs[si]), float(cys[si])])
        planned.append(
            {
                "id": f"obj_{obj_idx}",
                "label": "Dış Çerçeve" if kind == "hollow_frame" else f"Obje {obj_idx - 1}",
                "kind": kind,
                "shape_hint": "hexagon" if kind == "hollow_frame" else "organic",
                "bbox": [x, y, w, h],
                "positive_points_xy": sample_pts
                or [[float(centroids[cid][0]), float(centroids[cid][1])]],
                "parent_id": None,
                "z_order": 2 if kind == "hollow_frame" else obj_idx + 2,
            }
        )

    if bottom_text_boxes:
        tx1 = min(b[0] for b in bottom_text_boxes)
        ty1 = min(b[1] for b in bottom_text_boxes)
        tx2 = max(b[2] for b in bottom_text_boxes)
        ty2 = max(b[3] for b in bottom_text_boxes)
        planned.append(
            {
                "id": "obj_text",
                "label": "Yazı Bloğu",
                "kind": "text_block",
                "shape_hint": "text",
                "bbox": [tx1, ty1, max(2, tx2 - tx1), max(2, ty2 - ty1)],
                "positive_points_xy": [[(tx1 + tx2) / 2.0, (ty1 + ty2) / 2.0]],
                "parent_id": None,
                "z_order": len(planned) + 5,
            }
        )

    return normalize_planned_objects(planned, img_w, img_h, fg_mask)


async def plan_semantic_objects(
    image_rgba: np.ndarray,
    proxy_client: AntigravityProxyClient | None,
    *,
    granularity: str = "detailed",
) -> dict[str, Any]:
    """VLM ile gorseldeki tum objeleri ve alt parcalari tespit eder (yoksa fallback)."""
    img_h, img_w = image_rgba.shape[:2]
    fg_mask = strip_opaque_outer_canvas(image_rgba)
    if int(np.sum(fg_mask)) < 16:
        return {"objects": [], "modelUsed": "empty", "fg_mask": fg_mask}

    if proxy_client is not None:
        settings = get_settings()
        preview_b64 = _build_vlm_preview_b64(image_rgba, fg_mask)
        user_text = (
            "Bu gorseli birbirinden bagimsiz hareket ettirilebilir katmanlara ayiracagiz. "
            f"Detay seviyesi: {granularity}. Tum ana objeleri, varsa dis cerceveyi, "
            "arkadaki rozet/zemin plakasini, anlamli alt parcalari (goz, masa kenari, ayak) "
            "ve yazi satirlarini tekil parcalar halinde JSON olarak dondur."
        )
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": _PLANNER_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": user_text},
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:image/jpeg;base64,{preview_b64}"},
                    },
                ],
            },
        ]

        for model_name in (settings.antigravity_smart_model, settings.antigravity_fast_model):
            try:
                completion = await asyncio.wait_for(
                    proxy_client.chat_completions(messages, model=model_name),
                    timeout=25.0,
                )
                choices = completion.get("choices") or []
                content = ""
                if choices and isinstance(choices[0], dict):
                    content = str(choices[0].get("message", {}).get("content") or "")
                parsed = _extract_json_payload(content)
                raw_objs = (
                    parsed.get("objects")
                    if isinstance(parsed, dict)
                    else (parsed if isinstance(parsed, list) else None)
                )
                if isinstance(raw_objs, list) and raw_objs:
                    cleaned = normalize_planned_objects(raw_objs, img_w, img_h, fg_mask)
                    if cleaned:
                        return {
                            "objects": cleaned,
                            "modelUsed": model_name,
                            "fg_mask": fg_mask,
                        }
            except (ProviderError, TimeoutError, ValueError, TypeError):
                continue

    fallback = _fallback_plan_objects(image_rgba, fg_mask)
    return {"objects": fallback, "modelUsed": "deterministic-fallback", "fg_mask": fg_mask}


__all__ = [
    "normalize_planned_objects",
    "plan_semantic_objects",
    "strip_opaque_outer_canvas",
]
