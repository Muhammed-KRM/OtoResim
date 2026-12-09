"""VTracer 1.0.0 tabanli cok renkli (stacked spline) SVG vektorlestirici."""

from __future__ import annotations

import re
from collections.abc import Callable

import numpy as np

_SENTINEL_COLORS: tuple[tuple[int, int, int], ...] = (
    (1, 254, 2),
    (254, 1, 252),
    (2, 252, 254),
    (18, 1, 253),
    (253, 2, 19),
    (3, 253, 252),
)

_PATH_CMD_RE = re.compile(r"([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)")
_NUM_RE = re.compile(r"[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?")
_TRANSLATE_RE = re.compile(r"translate\(\s*([-+0-9.eE]+)(?:[\s,]+([-+0-9.eE]+))?\s*\)", re.I)
_HEX_RE = re.compile(r"^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$")


def _parse_hex_rgb(hex_color: str) -> tuple[int, int, int] | None:
    m = _HEX_RE.match(hex_color.strip())
    if not m:
        return None
    raw = m.group(1)
    if len(raw) == 3:
        return (int(raw[0] * 2, 16), int(raw[1] * 2, 16), int(raw[2] * 2, 16))
    return (int(raw[0:2], 16), int(raw[2:4], 16), int(raw[4:6], 16))


def _pick_sentinel_rgb(crop_rgba: np.ndarray) -> tuple[int, int, int]:
    opaque_mask = crop_rgba[:, :, 3] > 20
    if not np.any(opaque_mask):
        return _SENTINEL_COLORS[0]

    fg_rgb = crop_rgba[:, :, :3][opaque_mask].astype(np.float32)
    # Hizli kontrol icin gerekirse alt ornekleme yap
    if len(fg_rgb) > 4096:
        step = max(1, len(fg_rgb) // 4096)
        fg_rgb = fg_rgb[::step]

    best_col = _SENTINEL_COLORS[0]
    best_dist = -1.0
    for cand in _SENTINEL_COLORS:
        cand_vec = np.array(cand, dtype=np.float32)
        min_d = float(np.min(np.linalg.norm(fg_rgb - cand_vec, axis=1)))
        if min_d > 65.0:
            return cand
        if min_d > best_dist:
            best_dist = min_d
            best_col = cand
    return best_col


def bake_svg_path_translate(d: str, tx: float, ty: float) -> str:
    """SVG <path d='...'> icindeki mutlak koordinatlara translate(tx, ty) uygular."""
    if abs(tx) < 1e-4 and abs(ty) < 1e-4:
        return d

    out_parts: list[str] = []
    first_command = True
    for match in _PATH_CMD_RE.finditer(d):
        cmd = match.group(1)
        nums = [float(v) for v in _NUM_RE.findall(match.group(2))]

        if cmd in ("Z", "z"):
            out_parts.append(cmd)
            first_command = False
            continue

        if cmd in ("M", "L", "T") or (cmd == "m" and first_command):
            # Ilk 'm' SVG standardina gore mutlak baslangic kabul edilir; sonrakiler gorecelidir
            new_nums: list[str] = []
            for idx in range(0, len(nums) - 1, 2):
                is_abs = cmd in ("M", "L", "T") or (cmd == "m" and first_command and idx == 0)
                nx = nums[idx] + (tx if is_abs else 0.0)
                ny = nums[idx + 1] + (ty if is_abs else 0.0)
                new_nums.append(f"{nx:.2f}")
                new_nums.append(f"{ny:.2f}")
            out_parts.append(f"{cmd} {' '.join(new_nums)}")
        elif cmd == "H":
            out_parts.append("H " + " ".join(f"{v + tx:.2f}" for v in nums))
        elif cmd == "V":
            out_parts.append("V " + " ".join(f"{v + ty:.2f}" for v in nums))
        elif cmd == "C":
            new_nums = []
            for idx in range(0, len(nums) - 5, 6):
                for j in range(0, 6, 2):
                    new_nums.append(f"{nums[idx + j] + tx:.2f}")
                    new_nums.append(f"{nums[idx + j + 1] + ty:.2f}")
            out_parts.append(f"C {' '.join(new_nums)}")
        elif cmd in ("S", "Q"):
            new_nums = []
            for idx in range(0, len(nums) - 3, 4):
                for j in range(0, 4, 2):
                    new_nums.append(f"{nums[idx + j] + tx:.2f}")
                    new_nums.append(f"{nums[idx + j + 1] + ty:.2f}")
            out_parts.append(f"{cmd} {' '.join(new_nums)}")
        elif cmd == "A":
            new_nums = []
            for idx in range(0, len(nums) - 6, 7):
                new_nums.extend(
                    [
                        f"{nums[idx]:.2f}",
                        f"{nums[idx + 1]:.2f}",
                        f"{nums[idx + 2]:.2f}",
                        f"{int(round(nums[idx + 3]))}",
                        f"{int(round(nums[idx + 4]))}",
                        f"{nums[idx + 5] + tx:.2f}",
                        f"{nums[idx + 6] + ty:.2f}",
                    ]
                )
            out_parts.append(f"A {' '.join(new_nums)}")
        else:
            out_parts.append(f"{cmd} {' '.join(f'{v:.2f}' for v in nums)}")

        first_command = False

    return " ".join(out_parts)


def _extract_attr(tag: str, attr_name: str) -> str | None:
    pattern = rf'\b{re.escape(attr_name)}\s*=\s*(?:"([^"]*)"|\'([^\']*)\')'
    m = re.search(pattern, tag, re.IGNORECASE)
    if not m:
        return None
    return m.group(1) if m.group(1) is not None else m.group(2)


def _rgb_dist(a: tuple[int, int, int], b: tuple[int, int, int]) -> float:
    return float(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) ** 0.5)


def vectorize_rgba_object_to_svg(
    crop_rgba: np.ndarray,
    *,
    kind: str = "graphic_object",
    solid_hex: str | None = None,
    polygon_pts: np.ndarray | None = None,
    fallback_svg_fn: Callable[[np.ndarray], str] | None = None,
) -> tuple[str, str]:
    """Tek bir nesneyi cok renkli stacked spline SVG'ye (<svg> + dominant fillHex) cevirir."""
    h, w = crop_rgba.shape[:2]
    opaque = crop_rgba[:, :, 3] > 20
    if not np.any(opaque):
        return "", (solid_hex or "#E8B204")

    dominant_hex = solid_hex
    if not dominant_hex:
        med = np.median(crop_rgba[:, :, :3][opaque].reshape(-1, 3), axis=0)
        r, g, b = (max(0, min(255, int(round(float(c))))) for c in med)
        dominant_hex = f"#{r:02X}{g:02X}{b:02X}"

    if kind == "backing_plate" and polygon_pts is not None and len(polygon_pts) >= 3:
        cmds: list[str] = []
        for idx, (px, py) in enumerate(polygon_pts):
            cmd = "M" if idx == 0 else "L"
            cmds.append(f"{cmd} {float(px):.2f} {float(py):.2f}")
        d_poly = " ".join(cmds) + " Z"
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" '
            f'width="{w}" height="{h}"><path fill-rule="evenodd" d="{d_poly}"/></svg>'
        )
        return svg, dominant_hex

    sentinel = _pick_sentinel_rgb(crop_rgba)
    keyed_rgb = crop_rgba[:, :, :3].copy()
    keyed_rgb[~opaque] = np.array(sentinel, dtype=np.uint8)
    keyed_rgba = np.dstack([keyed_rgb, np.full((h, w), 255, dtype=np.uint8)])

    try:
        import vtracer

        cfg = vtracer.Config(
            clustering="color-cluster",
            hierarchical="cutout",
            mode="spline",
            filter_speckle=4,
            color_precision=6,
            layer_difference=14,
            corner_threshold=60,
            length_threshold=4.0,
            max_iterations=10,
            splice_threshold=45,
            path_precision=2,
        )
        raw_svg: str = cfg.convert_pixels(bytes(keyed_rgba.tobytes()), w, h)
    except Exception:
        raw_svg = ""

    kept_paths: list[dict[str, str]] = []
    if raw_svg:
        for tag_match in re.finditer(r"<path\b[^>]*>", raw_svg, re.IGNORECASE):
            tag = tag_match.group(0)
            d = _extract_attr(tag, "d")
            if not d:
                continue
            fill = _extract_attr(tag, "fill") or ""
            rgb_fill = _parse_hex_rgb(fill)
            if rgb_fill is not None and _rgb_dist(rgb_fill, sentinel) <= 36.0:
                continue
            transform_attr = _extract_attr(tag, "transform") or ""
            t_match = _TRANSLATE_RE.search(transform_attr)
            if t_match:
                tx = float(t_match.group(1))
                ty = float(t_match.group(2) or 0.0)
                d = bake_svg_path_translate(d, tx, ty)
            kept_paths.append({"d": d, "fill": fill or dominant_hex})

    if not kept_paths:
        if fallback_svg_fn is not None:
            return fallback_svg_fn(opaque), dominant_hex
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" '
            f'width="{w}" height="{h}"><path fill-rule="evenodd" '
            f'd="M 0 0 L {w} 0 L {w} {h} L 0 {h} Z"/></svg>',
            dominant_hex,
        )

    if len(kept_paths) == 1:
        single_d = kept_paths[0]["d"]
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" '
            f'width="{w}" height="{h}"><path fill-rule="evenodd" d="{single_d}"/></svg>'
        )
        return svg, kept_paths[0]["fill"]

    path_tags: list[str] = []
    for p in kept_paths:
        path_tags.append(f'<path fill-rule="evenodd" fill="{p["fill"]}" d="{p["d"]}"/>')
    body = "".join(path_tags)
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" '
        f'width="{w}" height="{h}">{body}</svg>'
    )
    return svg, dominant_hex


__all__: list[str] = ["bake_svg_path_translate", "vectorize_rgba_object_to_svg"]
