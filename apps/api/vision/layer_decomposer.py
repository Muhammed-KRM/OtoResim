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


def split_graphic_into_sublayers(
    image_rgba: np.ndarray,
    *,
    base_name: str = "Logo",
) -> list[dict[str, Any]]:
    """Cok tonlu/parcali bir RGBA logoyu sifir piksel kaybiyla renk ve bolum katmanlarina ayirir.

    Not: Her on plan pikseli tam olarak tek bir alt katmana atanir (Partition of Unity),
    boylece alt katmanlar ust uste bindirildiginde orijinal piksel verisi %100 korunur.
    """
    if image_rgba.ndim != 3 or image_rgba.shape[2] != 4:
        return []

    img_h, img_w = image_rgba.shape[:2]
    alpha = image_rgba[:, :, 3]
    fg_mask = alpha > 12
    fg_count = int(np.sum(fg_mask))
    if fg_count < 16:
        return []

    rgb = image_rgba[:, :, :3]
    fg_rgb = rgb[fg_mask].astype(np.float32)
    rgb_std = float(np.mean(np.std(fg_rgb, axis=0)))

    # Tek renkli sentetik sekillerde mevcut tek-katman davranisini koru
    if rgb_std < 10.0:
        bbox = _compute_tight_bbox(fg_mask)
        if bbox is None:
            return []
        return [
            {
                "type": "foreground_object",
                "label": f"{base_name} Özne",
                "semanticRole": "subject",
                "bbox": bbox,
                "area": fg_count,
                "mask": fg_mask,
                "explicit_z": 1,
            }
        ]

    # CIE-LAB uzayinda K=3 deterministik renk/parlaklik kumeleme
    lab_img = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    fg_lab = lab_img[fg_mask].astype(np.float32)
    cv2.setRNGSeed(42)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 0.5)
    _, labels_1d, centers = cv2.kmeans(
        fg_lab,
        3,
        None,
        criteria,
        3,
        cv2.KMEANS_PP_CENTERS,
    )
    labels_flat = labels_1d.ravel()
    # Parlaklik (L) ve koyuluga gore siralama: 0=en koyu (kahverengi/kontur), 1=orta, 2=parlak altin
    order_by_l = np.argsort(centers[:, 0])
    dark_id = int(order_by_l[0])
    mid_id = int(order_by_l[1])
    bright_id = int(order_by_l[2])

    fg_ys, fg_xs = np.where(fg_mask)
    dark_mask = np.zeros((img_h, img_w), dtype=bool)
    mid_mask = np.zeros((img_h, img_w), dtype=bool)
    bright_mask = np.zeros((img_h, img_w), dtype=bool)

    dark_sel = labels_flat == dark_id
    mid_sel = labels_flat == mid_id
    bright_sel = labels_flat == bright_id

    dark_mask[fg_ys[dark_sel], fg_xs[dark_sel]] = True
    mid_mask[fg_ys[mid_sel], fg_xs[mid_sel]] = True
    bright_mask[fg_ys[bright_sel], fg_xs[bright_sel]] = True

    light_surface_mask = mid_mask | bright_mask
    min_part_area = max(12, int(0.008 * fg_count))

    sublayers: list[dict[str, Any]] = []
    # Yuksek grafiklerde dikey orta bel noktasini (ust figur vs alt kaide/masa) kontrol et
    if img_h >= 96 and int(np.sum(light_surface_mask)) >= min_part_area * 2:
        row_counts = np.sum(light_surface_mask, axis=1)
        y_start = int(img_h * 0.30)
        y_end = max(y_start + 1, int(img_h * 0.68))
        search_band = row_counts[y_start:y_end]
        split_y = y_start + int(np.argmin(search_band))

        upper_gold = light_surface_mask.copy()
        upper_gold[split_y:, :] = False
        lower_gold = light_surface_mask.copy()
        lower_gold[:split_y, :] = False

        if int(np.sum(upper_gold)) >= min_part_area and int(np.sum(lower_gold)) >= min_part_area:
            candidates_spec = [
                (f"{base_name} · Alt Sembol / Kaide", "subject_lower", lower_gold, 1),
                (f"{base_name} · Üst Figür", "subject_upper", upper_gold, 2),
                (f"{base_name} · Kahverengi & Koyu Detaylar", "detail_shadow", dark_mask, 3),
            ]
        else:
            candidates_spec = [
                (f"{base_name} · Kehribar Gölge Yüzeyler", "midtone_surface", mid_mask, 1),
                (f"{base_name} · Canlı Altın Yüzeyler", "highlight_surface", bright_mask, 2),
                (f"{base_name} · Kahverengi & Koyu Detaylar", "detail_shadow", dark_mask, 3),
            ]
    else:
        candidates_spec = [
            (f"{base_name} · Kehribar Gölge Yüzeyler", "midtone_surface", mid_mask, 1),
            (f"{base_name} · Canlı Altın Yüzeyler", "highlight_surface", bright_mask, 2),
            (f"{base_name} · Kahverengi & Koyu Detaylar", "detail_shadow", dark_mask, 3),
        ]

    used_mask = np.zeros((img_h, img_w), dtype=bool)
    for label, role, mask_bool, z_idx in candidates_spec:
        part_area = int(np.sum(mask_bool))
        if part_area < 4:
            continue
        bbox = _compute_tight_bbox(mask_bool)
        if bbox is None:
            continue
        used_mask |= mask_bool
        sublayers.append(
            {
                "type": "foreground_object",
                "label": label,
                "semanticRole": role,
                "bbox": bbox,
                "area": part_area,
                "mask": mask_bool,
                "explicit_z": z_idx,
            }
        )

    # Kucuk artakalan pikseller varsa sifir piksel kaybi icin son katmana ekle
    leftover = fg_mask & (~used_mask)
    if np.any(leftover) and sublayers:
        sublayers[-1]["mask"] = sublayers[-1]["mask"] | leftover
        sublayers[-1]["area"] = int(np.sum(sublayers[-1]["mask"]))
        bbox = _compute_tight_bbox(sublayers[-1]["mask"])
        if bbox is not None:
            sublayers[-1]["bbox"] = bbox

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
    ) -> None:
        self._proxy_client = proxy_client
        self._log_repo = log_repo
        self._complexity_threshold = complexity_threshold
        self._ai_fill_fn = ai_fill_fn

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
            if any(f in ("logo_parts", "color_parts") for f in string_filters):
                parts = split_graphic_into_sublayers(image_rgba, base_name="Logo")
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
            obj_mask = item["mask"]
            crop_mask = obj_mask[y : y + h, x : x + w]
            src_crop = image_rgba[y : y + h, x : x + w]

            # Maske icindeki RGB pikseller kaynaktan 0-fark (bit-birebir) kopyalanir
            extracted_rgba = np.zeros((h, w, 4), dtype=np.uint8)
            extracted_rgba[crop_mask, :3] = src_crop[crop_mask, :3]
            src_alpha = src_crop[crop_mask, 3]
            extracted_rgba[crop_mask, 3] = np.where(src_alpha > 0, src_alpha, 255).astype(np.uint8)

            layers.append(
                {
                    "type": item["type"],
                    "label": item["label"],
                    "semanticRole": item.get("semanticRole"),
                    "bbox": [x, y, w, h],
                    "z_index": idx,
                    "fill_method": "extract_exact",
                    "rgba_b64": encode_rgba_to_png_b64(extracted_rgba),
                    "original_pixel_preserved": True,
                }
            )

        return {
            "layers": layers,
            "background_rgba_b64": background_rgba_b64,
            "background_fill_method": fill_result["method"],
            "ai_called": fill_result["ai_called"],
            "complexity": fill_result["complexity"],
            "crop_box": fill_result["crop_box"],
            "z_order_source": z_order_source,
        }
