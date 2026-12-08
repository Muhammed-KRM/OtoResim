"""Karakter poz eskizi ayristirma (T27), 1.6x crop-stitch (T28) ve ust parmak maskesi (T29)."""

from __future__ import annotations

import io
import math
from typing import Any

import cv2
import httpx
import numpy as np
from PIL import Image

from api.config import get_settings
from api.core.exceptions import ProviderError
from api.core.observability import trace_call
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.vision.color_sketch_parser import LegendEntry, extract_color_regions

POSE_COLOR_LEGEND: tuple[LegendEntry, ...] = (
    LegendEntry(color_hex="#FF0000", label="right_arm", semantic_role="right_arm"),
    LegendEntry(color_hex="#00C853", label="left_arm", semantic_role="left_arm"),
    LegendEntry(color_hex="#0066FF", label="prop_axis", semantic_role="prop_axis"),
)

_POSE_PART_ORDER: tuple[str, ...] = ("right_arm", "left_arm", "prop_axis")


def _validate_rgba(arr: np.ndarray, name: str) -> None:
    """Girdi dizisinin H x W x 4 uint8 RGBA biciminde oldugunu dogrular."""
    if not isinstance(arr, np.ndarray):
        raise ValueError(f"{name} bir numpy.ndarray olmalidir.")
    if arr.ndim != 3 or arr.shape[2] != 4:
        raise ValueError(f"{name} H x W x 4 boyutunda olmalidir, gelen: {arr.shape}")
    if arr.shape[0] <= 0 or arr.shape[1] <= 0:
        raise ValueError(f"{name} yukseklik ve genislik sifirdan buyuk olmalidir.")
    if arr.dtype != np.uint8:
        raise ValueError(f"{name} uint8 tipinde olmalidir, gelen: {arr.dtype}")


def _encode_png_bytes(rgba: np.ndarray) -> bytes:
    """RGBA dizisini bellek ici PNG baytlarina donusturur."""
    buf = io.BytesIO()
    Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG")
    return buf.getvalue()


def _decode_png_bytes_to_rgba(image_bytes: bytes, target_hw: tuple[int, int]) -> np.ndarray:
    """AI yanit gorselini cozer ve hedef (H, W) boyutuna esitler."""
    with Image.open(io.BytesIO(image_bytes)) as img:
        arr = np.asarray(img.convert("RGBA"), dtype=np.uint8)

    target_h, target_w = target_hw
    if arr.shape[:2] != (target_h, target_w):
        interp = (
            cv2.INTER_AREA
            if arr.shape[0] > target_h or arr.shape[1] > target_w
            else cv2.INTER_LINEAR
        )
        arr = cv2.resize(arr, (target_w, target_h), interpolation=interp)
    return arr


def _estimate_axis_angle_deg(mask: np.ndarray) -> float | None:
    """Ikili uzuv/prop maskesinden PCA tabanli iskelet yonu acisini (-180..180) hesaplar."""
    ys, xs = np.nonzero(mask > 0)
    if xs.size < 2:
        return None

    pts = np.column_stack((xs.astype(np.float64), ys.astype(np.float64)))
    centered = pts - pts.mean(axis=0)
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

        if neg_spread > pos_spread * 1.2:
            ux, uy = -ux, -uy
        elif abs(pos_spread - neg_spread) <= max(pos_spread, neg_spread, 1.0) * 0.2:
            if uy < 0 or (abs(uy) < 1e-6 and ux < 0):
                ux, uy = -ux, -uy

    angle = math.degrees(math.atan2(uy, ux))
    return round(float(angle), 2)


def extract_character_pose_from_sketch(sketch_rgba: np.ndarray) -> dict[str, Any]:
    """Renkli eskizden kol/prop acilarini, sinir kutularini ve poz istemini cikarir (T27)."""
    regions = extract_color_regions(sketch_rgba, legend=list(POSE_COLOR_LEGEND))

    primary_by_role: dict[str, dict[str, Any]] = {}
    for region in regions:
        label = str(region.get("label") or "")
        if label in _POSE_PART_ORDER and label not in primary_by_role:
            primary_by_role[label] = region

    part_details: dict[str, dict[str, Any] | None] = {}
    angles: dict[str, float | None] = {}
    bboxes: dict[str, tuple[int, int, int, int] | None] = {}
    desc_segments: list[str] = []

    for role_name in _POSE_PART_ORDER:
        region = primary_by_role.get(role_name)
        if region is None:
            part_details[role_name] = None
            angles[role_name] = None
            bboxes[role_name] = None
            continue

        mask = region["mask"]
        angle_deg = _estimate_axis_angle_deg(mask)
        bbox = tuple(int(v) for v in region["bbox"])
        area_px = int(region["area_px"])
        color_hex = str(region["color_hex"])

        part_details[role_name] = {
            "label": role_name,
            "semantic_role": role_name,
            "color_hex": color_hex,
            "bbox": bbox,
            "area_px": area_px,
            "angle_deg": angle_deg,
        }
        angles[role_name] = angle_deg
        bboxes[role_name] = bbox

        angle_str = f"{angle_deg:.2f} deg" if angle_deg is not None else "undetermined"
        desc_segments.append(
            f"{role_name} oriented at {angle_str} within "
            f"bbox=({bbox[0]}, {bbox[1]}, {bbox[2]}, {bbox[3]})"
        )

    if desc_segments:
        pose_description = "Character pose skeleton: " + "; ".join(desc_segments) + "."
        if part_details["prop_axis"] is not None and (
            part_details["right_arm"] is not None or part_details["left_arm"] is not None
        ):
            pose_description += " Grip guidance: wrap hand fingers cleanly over prop_axis hilt."
    else:
        pose_description = "Character pose skeleton: no pose limbs or prop axis detected."

    return {
        "right_arm": part_details["right_arm"],
        "left_arm": part_details["left_arm"],
        "prop_axis": part_details["prop_axis"],
        "right_arm_angle_deg": angles["right_arm"],
        "left_arm_angle_deg": angles["left_arm"],
        "prop_angle_deg": angles["prop_axis"],
        "bboxes": bboxes,
        "pose_description": pose_description,
    }


def compute_context_crop_box(
    hand_bbox: tuple[int, int, int, int],
    canvas_width: int,
    canvas_height: int,
    scale: float = 1.6,
) -> tuple[int, int, int, int]:
    """El merkezini koruyarak scale (1.6x) oraninda tuval ici crop kutusu uretir (T28)."""
    if len(hand_bbox) != 4:
        raise ValueError(f"hand_bbox 4 ogeden (x, y, w, h) olusmalidir, gelen: {hand_bbox}")
    hx, hy, hw, hh = (int(hand_bbox[0]), int(hand_bbox[1]), int(hand_bbox[2]), int(hand_bbox[3]))
    if hw <= 0 or hh <= 0:
        raise ValueError(f"hand_bbox genislik ve yuksekligi pozitif olmalidir: {hand_bbox}")
    if canvas_width <= 0 or canvas_height <= 0:
        raise ValueError(f"Tuval boyutlari pozitif olmalidir: {canvas_width}x{canvas_height}")
    if scale <= 0.0:
        raise ValueError(f"scale sifirdan buyuk olmalidir, gelen: {scale}")

    center_x = hx + hw / 2.0
    center_y = hy + hh / 2.0

    cw = min(canvas_width, max(1, int(round(hw * scale))))
    ch = min(canvas_height, max(1, int(round(hh * scale))))

    cx = max(0, min(canvas_width - cw, int(round(center_x - cw / 2.0))))
    cy = max(0, min(canvas_height - ch, int(round(center_y - ch / 2.0))))
    return (cx, cy, cw, ch)


def _composite_source_over(base_rgba: np.ndarray, top_rgba: np.ndarray) -> np.ndarray:
    """top_rgba katmanini base_rgba uzerine Porter-Duff source-over alfa ile birlestirir."""
    base_f = base_rgba.astype(np.float32) / 255.0
    top_f = top_rgba.astype(np.float32) / 255.0

    a_top = top_f[:, :, 3:4]
    a_base = base_f[:, :, 3:4]
    out_a = a_top + a_base * (1.0 - a_top)

    safe_a = np.where(out_a > 1e-6, out_a, 1.0)
    out_rgb = (top_f[:, :, :3] * a_top + base_f[:, :, :3] * a_base * (1.0 - a_top)) / safe_a
    out_rgb = np.where(out_a > 1e-6, out_rgb, 0.0)

    out = np.concatenate([out_rgb, out_a], axis=2)
    return np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)


def _build_inner_core_feather_mask(
    height: int,
    width: int,
    feather_px: int = 12,
) -> np.ndarray:
    """Sinirda 0.0, ic cekirdekte 1.0 olan Gauss gecisli ic-cekirdek karisim maskesi uretir."""
    if feather_px <= 0 or height <= 2 or width <= 2:
        return np.ones((height, width), dtype=np.float32)

    max_possible = max(1, (min(height, width) - 1) // 2)
    eff_feather = min(feather_px, max_possible)

    ys = np.arange(height, dtype=np.float32)[:, None]
    xs = np.arange(width, dtype=np.float32)[None, :]

    dist_top = ys
    dist_bottom = (height - 1) - ys
    dist_left = xs
    dist_right = (width - 1) - xs
    dist_to_edge = np.minimum(np.minimum(dist_top, dist_bottom), np.minimum(dist_left, dist_right))

    t = np.clip(dist_to_edge / float(eff_feather), 0.0, 1.0)
    # Gauss egimli rampa: t=0 noktasinda kesin 0.0, t=1 noktasinda kesin 1.0
    sigma = 0.36
    g_t = np.exp(-((1.0 - t) ** 2) / (2.0 * sigma * sigma))
    g_0 = math.exp(-1.0 / (2.0 * sigma * sigma))
    mask = (g_t - g_0) / (1.0 - g_0)
    mask = np.clip(mask, 0.0, 1.0).astype(np.float32)
    mask[0, :] = 0.0
    mask[-1, :] = 0.0
    mask[:, 0] = 0.0
    mask[:, -1] = 0.0
    return mask


def _sample_skin_color(char_crop: np.ndarray) -> tuple[int, int, int]:
    """Karakter crop icindeki opak el piksellerinden temsilci ten/el RGB rengi ornekler."""
    opaque = char_crop[:, :, 3] > 128
    if np.any(opaque):
        med = np.median(char_crop[:, :, :3][opaque], axis=0)
        return (
            int(np.clip(round(float(med[0])), 0, 255)),
            int(np.clip(round(float(med[1])), 0, 255)),
            int(np.clip(round(float(med[2])), 0, 255)),
        )
    return (224, 172, 138)


def _deterministic_finger_wrap(
    char_crop: np.ndarray,
    prop_crop: np.ndarray,
    hand_bbox_in_crop: tuple[int, int, int, int],
) -> np.ndarray:
    """Proxy olmadiginda veya hata verdiginde prop uzerine deterministik kivrili parmaklar cizer."""
    ch, cw = char_crop.shape[:2]
    composite = _composite_source_over(char_crop, prop_crop)
    skin_r, skin_g, skin_b = _sample_skin_color(char_crop)

    # Prop rengiyle ayniysa parmak kontrastini koru
    prop_opaque = prop_crop[:, :, 3] > 16
    if not np.any(prop_opaque):
        return composite

    hx, hy, hw, hh = hand_bbox_in_crop
    hand_mask = np.zeros((ch, cw), dtype=bool)
    x1 = max(0, hx)
    y1 = max(0, hy)
    x2 = min(cw, hx + hw)
    y2 = min(ch, hy + hh)
    if x2 > x1 and y2 > y1:
        hand_mask[y1:y2, x1:x2] = True

    grip_zone = prop_opaque & hand_mask
    if not np.any(grip_zone):
        grip_zone = prop_opaque

    ys, xs = np.nonzero(grip_zone)
    gx_min, gx_max = int(xs.min()), int(xs.max())
    gy_min, gy_max = int(ys.min()), int(ys.max())
    gw = max(4, gx_max - gx_min + 1)
    gh = max(4, gy_max - gy_min + 1)

    prop_med = np.median(prop_crop[:, :, :3][grip_zone], axis=0)
    skin_vec = np.array([skin_r, skin_g, skin_b], dtype=np.float32)
    if float(np.linalg.norm(skin_vec - prop_med)) < 45.0:
        skin_r, skin_g, skin_b = (232, 178, 142)
        if float(np.linalg.norm(np.array([skin_r, skin_g, skin_b]) - prop_med)) < 45.0:
            skin_r, skin_g, skin_b = (210, 145, 110)

    finger_overlay = np.zeros((ch, cw, 4), dtype=np.uint8)
    shadow_r = max(0, int(skin_r * 0.72))
    shadow_g = max(0, int(skin_g * 0.72))
    shadow_b = max(0, int(skin_b * 0.72))

    # 3 veya 4 kivrili parmak bogumu ciz (prop uzerinden gececek sekilde)
    num_fingers = 3 if gh < 18 else 4
    span_y = max(num_fingers * 3, int(gh * 0.7))
    start_y = gy_min + max(0, (gh - span_y) // 2)
    step_y = max(3, span_y // num_fingers)
    thickness = max(2, min(5, step_y - 1))

    finger_x1 = max(0, gx_min - 1)
    finger_x2 = min(cw - 1, gx_max + 1)
    if finger_x2 <= finger_x1:
        finger_x1 = max(0, (gx_min + gx_max) // 2 - max(2, gw // 2))
        finger_x2 = min(cw - 1, finger_x1 + max(4, gw))

    for idx in range(num_fingers):
        fy = min(ch - 2, max(1, start_y + idx * step_y + thickness // 2))
        cv2.line(
            finger_overlay,
            (finger_x1, fy + 1),
            (finger_x2, fy + 1),
            (shadow_r, shadow_g, shadow_b, 220),
            thickness=thickness + 1,
            lineType=cv2.LINE_AA,
        )
        cv2.line(
            finger_overlay,
            (finger_x1, fy),
            (finger_x2, fy),
            (skin_r, skin_g, skin_b, 255),
            thickness=thickness,
            lineType=cv2.LINE_AA,
        )

    return _composite_source_over(composite, finger_overlay)


def extract_upper_finger_mask(
    character_before_rgba: np.ndarray,
    stitched_crop_rgba: np.ndarray,
    prop_crop_rgba: np.ndarray,
) -> np.ndarray:
    """Prop bolgesinin ustune kivrilan parmak piksellerini RGBA maske olarak cikarir (T29)."""
    _validate_rgba(character_before_rgba, "character_before_rgba")
    _validate_rgba(stitched_crop_rgba, "stitched_crop_rgba")
    _validate_rgba(prop_crop_rgba, "prop_crop_rgba")

    if (
        character_before_rgba.shape != stitched_crop_rgba.shape
        or prop_crop_rgba.shape != stitched_crop_rgba.shape
    ):
        raise ValueError(
            "Tum crop dizileri ayni (H_crop x W_crop x 4) boyutunda olmalidir: "
            f"char={character_before_rgba.shape}, stitched={stitched_crop_rgba.shape}, "
            f"prop={prop_crop_rgba.shape}"
        )

    prop_mask = prop_crop_rgba[:, :, 3] > 16
    if not np.any(prop_mask):
        return np.zeros_like(stitched_crop_rgba, dtype=np.uint8)

    stitched_alpha = stitched_crop_rgba[:, :, 3]
    rgb_diff = np.linalg.norm(
        stitched_crop_rgba[:, :, :3].astype(np.float32)
        - prop_crop_rgba[:, :, :3].astype(np.float32),
        axis=2,
    )

    finger_candidates = prop_mask & (stitched_alpha > 16) & (rgb_diff >= 24.0)
    if not np.any(finger_candidates):
        return np.zeros_like(stitched_crop_rgba, dtype=np.uint8)

    candidate_u8 = np.where(finger_candidates, np.uint8(255), np.uint8(0))
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(candidate_u8, connectivity=8)
    cleaned_mask = np.zeros_like(candidate_u8)
    for comp_id in range(1, num_labels):
        if int(stats[comp_id, cv2.CC_STAT_AREA]) >= 4:
            cleaned_mask[labels == comp_id] = 255

    if not np.any(cleaned_mask):
        cleaned_mask = candidate_u8

    active = cleaned_mask > 0
    out_mask = np.zeros_like(stitched_crop_rgba, dtype=np.uint8)
    out_mask[active, :3] = stitched_crop_rgba[active, :3]
    out_mask[active, 3] = stitched_crop_rgba[active, 3]
    return out_mask


@trace_call()
async def stitch_hand_grip(
    character_rgba: np.ndarray,
    prop_rgba: np.ndarray,
    hand_bbox: tuple[int, int, int, int],
    prompt_hint: str = "Curl fingers naturally over the hilt",
    proxy_client: AntigravityProxyClient | None = None,
    feather_px: int = 12,
) -> dict[str, Any]:
    """1.6x baglam crop icinde el-prop kavramasi uretir, feather ile diker ve maske cikarir."""
    _validate_rgba(character_rgba, "character_rgba")
    _validate_rgba(prop_rgba, "prop_rgba")
    if character_rgba.shape != prop_rgba.shape:
        raise ValueError(
            f"character_rgba ve prop_rgba ayni boyutta olmalidir: "
            f"char={character_rgba.shape}, prop={prop_rgba.shape}"
        )
    if isinstance(feather_px, bool) or not isinstance(feather_px, int) or feather_px < 0:
        raise ValueError(f"feather_px negatif olmayan tam sayi olmalidir, gelen: {feather_px}")

    canvas_h, canvas_w = character_rgba.shape[:2]
    crop_box = compute_context_crop_box(hand_bbox, canvas_w, canvas_h, scale=1.6)
    cx, cy, cw, ch = crop_box

    char_crop = character_rgba[cy : cy + ch, cx : cx + cw].copy()
    prop_crop = prop_rgba[cy : cy + ch, cx : cx + cw].copy()
    composite_crop = _composite_source_over(char_crop, prop_crop)

    hand_in_crop = (
        int(hand_bbox[0]) - cx,
        int(hand_bbox[1]) - cy,
        int(hand_bbox[2]),
        int(hand_bbox[3]),
    )

    settings = get_settings()
    target_model = settings.antigravity_image_model
    model_used = "deterministic-finger-wrap"
    raw_stitched_crop: np.ndarray | None = None

    if proxy_client is not None:
        trimmed_hint = prompt_hint.strip() or "Curl fingers naturally over the hilt"
        prompt = (
            "Seamlessly curl and wrap the character's fingers from the hand region naturally "
            "over the prop hilt in the composited crop. Keep all geometry, lighting, and skin "
            f"tone consistent with the character. Guidance: {trimmed_hint}."
        )
        try:
            comp_png = _encode_png_bytes(composite_crop)
            char_png = _encode_png_bytes(char_crop)
            prop_png = _encode_png_bytes(prop_crop)
            ai_res = await proxy_client.generate_image(
                prompt,
                input_images=[
                    (comp_png, "image/png"),
                    (char_png, "image/png"),
                    (prop_png, "image/png"),
                ],
                model=target_model,
            )
            raw_stitched_crop = _decode_png_bytes_to_rgba(ai_res.image_bytes, (ch, cw))
            model_used = ai_res.model_name or target_model
        except (ProviderError, httpx.HTTPError, ValueError, OSError):
            raw_stitched_crop = None

    if raw_stitched_crop is None:
        raw_stitched_crop = _deterministic_finger_wrap(char_crop, prop_crop, hand_in_crop)
        model_used = "deterministic-finger-wrap"

    upper_finger_crop = extract_upper_finger_mask(char_crop, raw_stitched_crop, prop_crop)
    feather_mask = _build_inner_core_feather_mask(ch, cw, feather_px=feather_px)

    # Acikta kalan bare prop piksellerini karakter katmanina pisirmemek icin haric tut
    prop_present = prop_crop[:, :, 3] > 16
    rgb_diff_from_prop = np.linalg.norm(
        raw_stitched_crop[:, :, :3].astype(np.float32) - prop_crop[:, :, :3].astype(np.float32),
        axis=2,
    )
    uncovered_prop = prop_present & (rgb_diff_from_prop < 24.0) & (char_crop[:, :, 3] <= 16)

    target_char_crop = raw_stitched_crop.copy()
    target_char_crop[uncovered_prop] = char_crop[uncovered_prop]

    alpha_3d = feather_mask[:, :, None]
    blended_crop = np.clip(
        np.round(
            char_crop.astype(np.float32) * (1.0 - alpha_3d)
            + target_char_crop.astype(np.float32) * alpha_3d
        ),
        0,
        255,
    ).astype(np.uint8)

    feathered_finger_crop = upper_finger_crop.copy()
    feathered_finger_crop[:, :, 3] = np.clip(
        np.round(feathered_finger_crop[:, :, 3].astype(np.float32) * feather_mask),
        0,
        255,
    ).astype(np.uint8)
    feathered_finger_crop[feathered_finger_crop[:, :, 3] == 0, :3] = 0

    stitched_character_rgba = character_rgba.copy()
    stitched_character_rgba[cy : cy + ch, cx : cx + cw] = blended_crop

    upper_finger_mask_rgba = np.zeros_like(character_rgba, dtype=np.uint8)
    upper_finger_mask_rgba[cy : cy + ch, cx : cx + cw] = feathered_finger_crop

    outside_mask = np.ones((canvas_h, canvas_w), dtype=bool)
    outside_mask[cy : cy + ch, cx : cx + cw] = False
    if np.any(outside_mask):
        outside_max_diff = int(
            np.max(
                np.abs(
                    stitched_character_rgba[outside_mask].astype(np.int16)
                    - character_rgba[outside_mask].astype(np.int16)
                )
            )
        )
    else:
        outside_max_diff = 0

    return {
        "stitched_character_rgba": stitched_character_rgba,
        "upper_finger_mask_rgba": upper_finger_mask_rgba,
        "upper_finger_mask_crop_rgba": feathered_finger_crop,
        "crop_box": crop_box,
        "outside_max_diff": outside_max_diff,
        "model_used": model_used,
    }
