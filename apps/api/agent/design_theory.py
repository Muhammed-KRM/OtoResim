"""Tasarim Teorisi Bilgi Motoru, 60-30-10 Renk Matematigi (T24) ve Vektor Logo Ureticisi."""

from __future__ import annotations

import colorsys
import contextvars
import json
import re
import xml.etree.ElementTree as ET
from html import escape
from typing import Any, Literal

import httpx

from api.config import get_settings
from api.core.exceptions import ProviderError, ValidationError
from api.core.observability import get_correlation_id, trace_call
from api.providers.antigravity_proxy import AntigravityProxyClient

ColorScheme = Literal["complementary", "analogous", "triadic", "split_complementary"]
LogoLayerId = Literal["outer_frame", "main_symbol", "effect_glow", "typography"]

GOLDEN_RATIO: float = 1.61803398875
SVG_NS: str = "http://www.w3.org/2000/svg"
ET.register_namespace("", SVG_NS)

_HEX_RE = re.compile(r"^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
_SCHEME_OFFSETS: dict[str, tuple[float, ...]] = {
    "complementary": (0.0, 180.0),
    "analogous": (0.0, 30.0, -30.0),
    "triadic": (0.0, 120.0, -120.0),
    "split_complementary": (0.0, 150.0, -150.0),
}
_FORBIDDEN_SVG_TAGS: frozenset[str] = frozenset(
    {
        "script",
        "foreignobject",
        "iframe",
        "object",
        "embed",
        "link",
        "meta",
        "base",
        "audio",
        "video",
        "applet",
    }
)
_TURKISH_CHAR_MAP = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")
_LAYER_META: tuple[tuple[LogoLayerId, str], ...] = (
    ("outer_frame", "Dis Cerceve"),
    ("main_symbol", "Ana Sembol"),
    ("effect_glow", "Isik ve Parlama"),
    ("typography", "Tipografi"),
)


def _normalize_search_text(value: str) -> str:
    return value.translate(_TURKISH_CHAR_MAP).casefold().strip()


def normalize_hex_color(color: str) -> str:
    """#RGB veya #RRGGBB bicimindeki hex rengi dogrular ve buyuk harf #RRGGBB dondurur."""
    if not isinstance(color, str):
        raise ValidationError("Hex renk kodu metin olmalidir.")
    cleaned = color.strip()
    if not _HEX_RE.match(cleaned):
        raise ValidationError(
            f"Gecersiz hex renk kodu: {color}",
            recovery_action="Rengi #RGB veya #RRGGBB formatinda girin (orn. #2563EB).",
        )
    raw = cleaned.lstrip("#").upper()
    if len(raw) == 3:
        raw = "".join(ch * 2 for ch in raw)
    return f"#{raw}"


def hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    """Hex renk kodunu (R, G, B) tam sayi uclusune donusturur."""
    norm = normalize_hex_color(hex_color)
    return int(norm[1:3], 16), int(norm[3:5], 16), int(norm[5:7], 16)


def rgb_to_hex(r: int, g: int, b: int) -> str:
    """(R, G, B) kanal degerlerini #RRGGBB hex metnine donusturur."""
    cr = max(0, min(255, int(r)))
    cg = max(0, min(255, int(g)))
    cb = max(0, min(255, int(b)))
    return f"#{cr:02X}{cg:02X}{cb:02X}"


def hex_to_hsl(hex_color: str) -> tuple[float, float, float]:
    """Hex renk kodunu (hue_deg [0..360), saturation [0..1], lightness [0..1]) dondurur."""
    r, g, b = hex_to_rgb(hex_color)
    h, l_val, s = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
    return round((h * 360.0) % 360.0, 4), round(s, 6), round(l_val, 6)


def hsl_to_hex(h_deg: float, s: float, l_val: float) -> str:
    """HSL degerlerinden #RRGGBB hex rengi uretir."""
    h_norm = (h_deg % 360.0) / 360.0
    s_norm = max(0.0, min(1.0, float(s)))
    l_norm = max(0.0, min(1.0, float(l_val)))
    r, g, b = colorsys.hls_to_rgb(h_norm, l_norm, s_norm)
    return rgb_to_hex(round(r * 255.0), round(g * 255.0), round(b * 255.0))


def _srgb_channel_to_linear(channel_8bit: int) -> float:
    c = channel_8bit / 255.0
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def relative_luminance(hex_color: str) -> float:
    """WCAG 2.1 tanimina gore bagil parlakligi (0.0 - 1.0) hesaplar."""
    r, g, b = hex_to_rgb(hex_color)
    return (
        0.2126 * _srgb_channel_to_linear(r)
        + 0.7152 * _srgb_channel_to_linear(g)
        + 0.0722 * _srgb_channel_to_linear(b)
    )


def wcag_contrast(hex_a: str, hex_b: str) -> dict[str, Any]:
    """Iki renk arasindaki WCAG 2.1 kontrast oranini ve AA/AAA gecis durumlarini hesaplar."""
    norm_a = normalize_hex_color(hex_a)
    norm_b = normalize_hex_color(hex_b)
    lum_a = relative_luminance(norm_a)
    lum_b = relative_luminance(norm_b)
    l1, l2 = max(lum_a, lum_b), min(lum_a, lum_b)
    ratio = (l1 + 0.05) / (l2 + 0.05)
    return {
        "hexA": norm_a,
        "hexB": norm_b,
        "ratio": round(ratio, 4),
        "aaNormal": ratio >= 4.5,
        "aaLarge": ratio >= 3.0,
        "aaaNormal": ratio >= 7.0,
        "aaaLarge": ratio >= 4.5,
    }


def _build_color_token(hex_color: str, ratio: float, role: str) -> dict[str, Any]:
    norm = normalize_hex_color(hex_color)
    h_deg, s, l_val = hex_to_hsl(norm)
    r, g, b = hex_to_rgb(norm)
    return {
        "hex": norm,
        "rgb": {"r": r, "g": g, "b": b},
        "hsl": {
            "h": round(h_deg, 2),
            "s": round(s * 100.0, 2),
            "l": round(l_val * 100.0, 2),
        },
        "ratio": ratio,
        "role": role,
    }


def compute_60_30_10_palette(
    primary_hex: str,
    scheme: ColorScheme = "complementary",
    background_hex: str | None = None,
) -> dict[str, Any]:
    """HSL renk cemberi acilariyla 60-30-10 renk paleti ve WCAG 2.1 kontrast analizi uretir."""
    if scheme not in _SCHEME_OFFSETS:
        raise ValidationError(
            f"Desteklenmeyen renk uyumu semasi: {scheme}",
            recovery_action=("complementary, analogous, triadic veya split_complementary secin."),
        )

    primary_norm = normalize_hex_color(primary_hex)
    bg_norm = normalize_hex_color(background_hex) if background_hex else "#111318"
    h_deg, s, l_val = hex_to_hsl(primary_norm)

    if scheme == "complementary":
        # %60 ana renk, %30 tonlanmis destek rengi, %10 tam (+180 deg) tamamlayici vurgu
        sec_s = max(0.12, s * 0.45) if s > 0.05 else s
        sec_l = max(0.18, l_val - 0.18) if l_val > 0.5 else min(0.84, l_val + 0.18)
        secondary_hex = hsl_to_hex(h_deg, sec_s, sec_l)
        accent_hex = hsl_to_hex((h_deg + 180.0) % 360.0, s, l_val)
    elif scheme == "analogous":
        secondary_hex = hsl_to_hex((h_deg + 30.0) % 360.0, s, l_val)
        accent_hex = hsl_to_hex((h_deg - 30.0) % 360.0, s, l_val)
    elif scheme == "triadic":
        secondary_hex = hsl_to_hex((h_deg + 120.0) % 360.0, s, l_val)
        accent_hex = hsl_to_hex((h_deg - 120.0) % 360.0, s, l_val)
    else:  # split_complementary
        secondary_hex = hsl_to_hex((h_deg + 150.0) % 360.0, s, l_val)
        accent_hex = hsl_to_hex((h_deg - 150.0) % 360.0, s, l_val)

    primary_token = _build_color_token(primary_norm, 0.60, "dominant")
    secondary_token = _build_color_token(secondary_hex, 0.30, "supporting")
    accent_token = _build_color_token(accent_hex, 0.10, "accent")

    return {
        "scheme": scheme,
        "primary": primary_token,
        "secondary": secondary_token,
        "accent": accent_token,
        "ratios": {
            "primary": 0.60,
            "secondary": 0.30,
            "accent": 0.10,
            "total": round(0.60 + 0.30 + 0.10, 4),
        },
        "harmony_angles_deg": {
            "primary": primary_token["hsl"]["h"],
            "secondary": secondary_token["hsl"]["h"],
            "accent": accent_token["hsl"]["h"],
            "offsets": list(_SCHEME_OFFSETS[scheme]),
        },
        "backgroundHex": bg_norm,
        "wcag": {
            "primaryOnBackground": wcag_contrast(primary_norm, bg_norm),
            "secondaryOnBackground": wcag_contrast(secondary_hex, bg_norm),
            "accentOnBackground": wcag_contrast(accent_hex, bg_norm),
            "accentOnPrimary": wcag_contrast(accent_hex, primary_norm),
            "primaryOnWhite": wcag_contrast(primary_norm, "#FFFFFF"),
            "primaryOnBlack": wcag_contrast(primary_norm, "#000000"),
        },
    }


_DESIGN_RULES: list[dict[str, Any]] = [
    {
        "id": "color-60-30-10",
        "title": "60-30-10 Renk Kuralı",
        "category": "color",
        "summary": (
            "Tasarımda görsel denge için alanın %60'ını ana (dominant) renge, %30'unu destekleyici "
            "ikincil renge ve %10'unu dikkat çekici vurgu rengine ayırın."
        ),
        "tokens": ["60%", "30%", "10%", "dominant", "ikincil", "vurgu", "renk-uyumu"],
        "formula": "Alan = 0.60 Primary + 0.30 Secondary + 0.10 Accent",
    },
    {
        "id": "color-wcag-contrast",
        "title": "WCAG Kontrast",
        "category": "color",
        "summary": (
            "WCAG 2.1 bağıl parlaklık oranına göre (L1 + 0.05) / (L2 + 0.05) normal metinde en az "
            "4.5:1 (AA) veya 7.0:1 (AAA), büyük metin ve ikonlarda en az 3.0:1 kontrast sağlayın."
        ),
        "tokens": ["wcag", "kontrast", "aa", "aaa", "4.5:1", "7.0:1", "erisebilirlik"],
        "formula": "(L1 + 0.05) / (L2 + 0.05) >= 4.5",
    },
    {
        "id": "comp-golden-ratio",
        "title": "Altın Oran 1:1.618 Grid",
        "category": "composition",
        "summary": (
            "Logo sembolü, çerçeve kalınlığı ve tipografi ölçeklerinde 1:1.618 (φ) Fibonacci "
            "oranlarını kullanarak doğal görsel akış ve orantılı hiyerarşi kurun."
        ),
        "tokens": ["altin-oran", "1:1.618", "phi", "fibonacci", "grid", "izgara"],
        "formula": "phi = 1.618034",
    },
    {
        "id": "comp-gestalt-figure-ground",
        "title": "Gestalt Yakınlık & Şekil-Zemin",
        "category": "composition",
        "summary": (
            "Yakınlık, benzerlik ve süreklilik ilkeleriyle ilişkili parçaları gruplayın; "
            "güçlü şekil-zemin ayrımı ile logonun tek renkte bile tanınmasını garanti edin."
        ),
        "tokens": ["gestalt", "yakinlik", "sekil-zemin", "siluet", "benzerlik"],
        "formula": "Net Siluet + Gruplanmis Parcalar",
    },
    {
        "id": "comp-negative-space",
        "title": "Negatif Alan Dengesi",
        "category": "composition",
        "summary": (
            "Sembol çevresinde ve iç boşluklarında en az %20-30 nefes alma payı (safe margin) "
            "bırakın; 16px favicon boyutunda detayların birbirine yapışmasını önleyin."
        ),
        "tokens": ["negatif-alan", "bosluk", "nefes-payi", "favicon", "olceklenebilirlik"],
        "formula": "Guvenli Bosluk >= %20 tuval genisligi",
    },
    {
        "id": "typo-pairing-hierarchy",
        "title": "Tipografi Eşleştirme & Hiyerarşi",
        "category": "typography",
        "summary": (
            "Geometrik veya güçlü bir başlık fontunu nötr bir alt metin fontuyla eşleştirin; "
            "büyük harf logolarda harf aralığını (tracking) +0.06em ile +0.14em arasında tutun."
        ),
        "tokens": ["tipografi", "font", "tracking", "kerning", "hiyerarsi", "eslestirme"],
        "formula": "Baslik Boyutu = Alt Metin * 1.618",
    },
]

_TYPOGRAPHY_PAIRINGS: list[dict[str, Any]] = [
    {
        "id": "pair-geometric-tech",
        "name": "Geometrik Modern",
        "displayFont": "Space Grotesk",
        "bodyFont": "Inter",
        "trackingEm": 0.1,
        "usage": "Teknoloji, SaaS ve minimalist geometrik markalar",
    },
    {
        "id": "pair-editorial-serif",
        "name": "Klasik Otorite",
        "displayFont": "Playfair Display",
        "bodyFont": "Source Sans 3",
        "trackingEm": 0.06,
        "usage": "Amblem, hukuk, finans ve lüks marka kimlikleri",
    },
    {
        "id": "pair-bauhaus-display",
        "name": "Bauhaus Grotesk",
        "displayFont": "Futura, Montserrat",
        "bodyFont": "DM Sans",
        "trackingEm": 0.12,
        "usage": "Mimari, sanat stüdyosu ve modern endüstriyel tasarım",
    },
]

_SAMPLE_CARDS: list[dict[str, Any]] = [
    {
        "id": "card-minimalist-geometric",
        "styleId": "minimalist_geometric",
        "title": "Minimalist Geometrik",
        "description": "Temiz çizgiler, altın oranlı dairesel odak ve yüksek negatif alan.",
        "colorRule": "complementary",
        "frameStyle": "circle",
        "lineStyle": "clean",
        "defaultPrimaryHex": "#2563EB",
        "recommendedTypography": "Space Grotesk",
        "tags": ["minimalist", "geometrik", "clean", "circle", "modern"],
    },
    {
        "id": "card-monogram",
        "styleId": "monogram",
        "title": "Monogram",
        "description": "Marka baş harflerini altıgen mühür içinde kilitleyen ikonik yapı.",
        "colorRule": "complementary",
        "frameStyle": "hexagon",
        "lineStyle": "bold",
        "defaultPrimaryHex": "#0F172A",
        "recommendedTypography": "Montserrat",
        "tags": ["monogram", "bas-harf", "hexagon", "bold", "kurumsal"],
    },
    {
        "id": "card-emblem",
        "styleId": "emblem",
        "title": "Emblem",
        "description": "Kalkan formunda çerçevelenmiş, çift tonlu geleneksel ve güçlü arma.",
        "colorRule": "split_complementary",
        "frameStyle": "shield",
        "lineStyle": "duotone",
        "defaultPrimaryHex": "#7C2D12",
        "recommendedTypography": "Playfair Display",
        "tags": ["emblem", "amblem", "arma", "shield", "duotone"],
    },
    {
        "id": "card-mascot",
        "styleId": "mascot",
        "title": "Maskot",
        "description": "Triadik canlı renklerle karakter odaklı rozet ve dinamik vurgu.",
        "colorRule": "triadic",
        "frameStyle": "badge",
        "lineStyle": "organic",
        "defaultPrimaryHex": "#EA580C",
        "recommendedTypography": "Space Grotesk",
        "tags": ["mascot", "maskot", "karakter", "badge", "triadic"],
    },
    {
        "id": "card-line-art",
        "styleId": "line_art",
        "title": "Line Art",
        "description": "Tek kalınlıkta sürekli kontur, çerçevesiz nefes alan zarif illüstrasyon.",
        "colorRule": "analogous",
        "frameStyle": "none",
        "lineStyle": "mono_line",
        "defaultPrimaryHex": "#0D9488",
        "recommendedTypography": "DM Sans",
        "tags": ["line-art", "cizgi", "mono-line", "analogous", "zarif"],
    },
    {
        "id": "card-bauhaus",
        "styleId": "bauhaus",
        "title": "Bauhaus",
        "description": "Daire, kare ve üçgen temel formların keskin blok kontrastıyla dengesi.",
        "colorRule": "triadic",
        "frameStyle": "square",
        "lineStyle": "geometric_block",
        "defaultPrimaryHex": "#DC2626",
        "recommendedTypography": "Futura, Montserrat",
        "tags": ["bauhaus", "kare", "geometrik", "triadic", "avangart"],
    },
]


def _matches_topic(item: dict[str, Any], needle: str) -> bool:
    haystack_parts: list[str] = []
    for key in (
        "id",
        "styleId",
        "title",
        "name",
        "category",
        "summary",
        "description",
        "colorRule",
        "frameStyle",
        "lineStyle",
        "displayFont",
        "bodyFont",
        "usage",
    ):
        val = item.get(key)
        if isinstance(val, str):
            haystack_parts.append(val)
    for list_key in ("tokens", "tags"):
        vals = item.get(list_key)
        if isinstance(vals, list):
            haystack_parts.extend(str(v) for v in vals)
    return needle in _normalize_search_text(" ".join(haystack_parts))


def get_design_theory_catalog(topic: str | None = None) -> dict[str, Any]:
    """Turkce tasarim teorisi kurallarini ve coklu secim destekli stil kartlarini dondurur."""
    needle = _normalize_search_text(topic) if topic else ""
    if not needle:
        rules = [dict(r) for r in _DESIGN_RULES]
        cards = [dict(c) for c in _SAMPLE_CARDS]
        pairings = [dict(p) for p in _TYPOGRAPHY_PAIRINGS]
    else:
        rules = [dict(r) for r in _DESIGN_RULES if _matches_topic(r, needle)]
        cards = [dict(c) for c in _SAMPLE_CARDS if _matches_topic(c, needle)]
        pairings = [dict(p) for p in _TYPOGRAPHY_PAIRINGS if _matches_topic(p, needle)]

    return {
        "topic": topic or None,
        "rules": rules,
        "sampleCards": cards,
        "typographyPairings": pairings,
        "totalRules": len(rules),
        "totalSampleCards": len(cards),
    }


def _extract_palette_hexes(palette: dict[str, Any] | None) -> dict[str, str]:
    """Farkli sekillerdeki palet sozluklerinden 60-30-10 hex renklerini guvenle cikarir."""
    default = compute_60_30_10_palette("#2563EB", "complementary")
    if not isinstance(palette, dict) or not palette:
        return {
            "primary": default["primary"]["hex"],
            "secondary": default["secondary"]["hex"],
            "accent": default["accent"]["hex"],
            "background": default["backgroundHex"],
        }

    def _pick(keys: tuple[str, ...], fallback_hex: str) -> str:
        for k in keys:
            val = palette.get(k)
            if isinstance(val, dict) and isinstance(val.get("hex"), str):
                return normalize_hex_color(val["hex"])
            if isinstance(val, str) and val.strip():
                return normalize_hex_color(val)
        return fallback_hex

    primary = _pick(("primary", "primaryHex"), default["primary"]["hex"])
    computed = compute_60_30_10_palette(primary, "complementary")
    secondary = _pick(("secondary", "secondaryHex"), computed["secondary"]["hex"])
    accent = _pick(("accent", "accentHex"), computed["accent"]["hex"])
    background = _pick(("background", "backgroundHex"), computed["backgroundHex"])
    return {
        "primary": primary,
        "secondary": secondary,
        "accent": accent,
        "background": background,
    }


def _strip_dangerous_xml_declarations(svg_text: str) -> str:
    cleaned = re.sub(r"<!DOCTYPE[^>]*>", "", svg_text, flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"<!ENTITY[^>]*>", "", cleaned, flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"<\?xml[^>]*\?>", "", cleaned, flags=re.IGNORECASE)
    return cleaned.strip()


def _local_tag_name(tag: str) -> str:
    if "}" in tag:
        return tag.rsplit("}", 1)[1].lower()
    return tag.lower()


def _is_safe_svg_attr(name: str, value: str) -> bool:
    local = _local_tag_name(name)
    if local.startswith("on"):
        return False
    val_lower = value.strip().lower()
    if any(
        bad in val_lower for bad in ("javascript:", "vbscript:", "data:text/html", "expression(")
    ):
        return False
    if local in {"href", "src", "xlink:href"} and val_lower.startswith(("http://", "https://")):
        return False
    return local != "style" or "url(http" not in val_lower


def _sanitize_element_tree(elem: ET.Element) -> ET.Element | None:
    if _local_tag_name(elem.tag) in _FORBIDDEN_SVG_TAGS:
        return None
    for attr_name in list(elem.attrib.keys()):
        if not _is_safe_svg_attr(attr_name, elem.attrib[attr_name]):
            del elem.attrib[attr_name]

    kept_children: list[ET.Element] = []
    for child in list(elem):
        safe_child = _sanitize_element_tree(child)
        if safe_child is not None:
            kept_children.append(safe_child)
    elem[:] = kept_children
    return elem


def sanitize_svg_fragment(fragment: str) -> str:
    """SVG parcasini XML agaci uzerinden temizler; script, on* ve foreignObject ogelerini siler."""
    if not isinstance(fragment, str) or not fragment.strip():
        return ""
    stripped = _strip_dangerous_xml_declarations(fragment)
    wrapped = f'<svg xmlns="{SVG_NS}" viewBox="0 0 512 512">{stripped}</svg>'
    try:
        root = ET.fromstring(wrapped)
    except ET.ParseError:
        return ""
    safe_root = _sanitize_element_tree(root)
    if safe_root is None:
        return ""
    parts = [ET.tostring(child, encoding="unicode") for child in safe_root]
    return "".join(parts).strip()


def sanitize_svg_document(svg_doc: str) -> str:
    """Tam SVG belgesini 512x512 viewBox ile dogrular ve zararli iceriklerden arindirir."""
    if not isinstance(svg_doc, str) or not svg_doc.strip():
        raise ValidationError("Bos SVG belgesi olusturulamaz.")
    stripped = _strip_dangerous_xml_declarations(svg_doc)
    try:
        root = ET.fromstring(stripped)
    except ET.ParseError as exc:
        raise ValidationError("SVG XML ayristirma hatasi.") from exc

    if _local_tag_name(root.tag) != "svg":
        raise ValidationError("Kok SVG etiketi <svg> olmalidir.")

    safe_root = _sanitize_element_tree(root)
    if safe_root is None:
        raise ValidationError("SVG icerigi guvenlik filtresinden gecemedi.")
    safe_root.set("viewBox", "0 0 512 512")
    return ET.tostring(safe_root, encoding="unicode")


def _build_deterministic_layers(
    *,
    brand_name: str,
    style: str,
    palette_hex: dict[str, str],
    frame_style: str,
    line_style: str,
) -> tuple[str, dict[LogoLayerId, str]]:
    """Deterministik 4 katmanli (Altin Oran + 60-30-10) duzenlenebilir SVG katmanlari uretir."""
    p = palette_hex["primary"]
    s = palette_hex["secondary"]
    a = palette_hex["accent"]
    bg = palette_hex["background"]

    stroke_w = {
        "clean": 8,
        "bold": 14,
        "mono_line": 6,
        "duotone": 10,
        "dashed": 7,
        "organic": 9,
        "geometric_block": 12,
    }.get(line_style, 8)
    dash_attr = ' stroke-dasharray="14 10"' if line_style == "dashed" else ""

    # 1) outer_frame
    frame_norm = frame_style.strip().lower()
    if frame_norm == "shield":
        frame_body = (
            f'<path d="M256 44 L418 106 V236 C418 338 346 410 256 456 '
            f'C166 410 94 338 94 236 V106 Z" fill="{bg}" fill-opacity="0.72" '
            f'stroke="{s}" stroke-width="{stroke_w}" stroke-linejoin="round"{dash_attr}/>'
        )
    elif frame_norm == "hexagon":
        frame_body = (
            f'<polygon points="256,42 426,140 426,336 256,434 86,336 86,140" '
            f'fill="{bg}" fill-opacity="0.72" stroke="{s}" '
            f'stroke-width="{stroke_w}" stroke-linejoin="round"{dash_attr}/>'
        )
    elif frame_norm == "square":
        frame_body = (
            f'<rect x="76" y="56" width="360" height="360" rx="28" fill="{bg}" '
            f'fill-opacity="0.72" stroke="{s}" stroke-width="{stroke_w}"{dash_attr}/>'
        )
    elif frame_norm == "badge":
        frame_body = (
            f'<circle cx="256" cy="224" r="184" fill="{bg}" fill-opacity="0.75" '
            f'stroke="{s}" stroke-width="{stroke_w}"{dash_attr}/>'
            f'<circle cx="256" cy="224" r="164" fill="none" stroke="{a}" '
            f'stroke-width="3" stroke-dasharray="8 8"/>'
        )
    elif frame_norm == "none":
        frame_body = (
            f'<path d="M96 92 H132 M96 92 V128 M416 92 H380 M416 92 V128" '
            f'fill="none" stroke="{s}" stroke-width="4" stroke-opacity="0.45" '
            f'stroke-linecap="round"/>'
        )
    else:  # circle
        frame_body = (
            f'<circle cx="256" cy="224" r="180" fill="{bg}" fill-opacity="0.72" '
            f'stroke="{s}" stroke-width="{stroke_w}"{dash_attr}/>'
        )
    outer_frame = f'<g id="layer-outer_frame" data-layer-role="outer_frame">{frame_body}</g>'

    # 2) main_symbol (Altin oran 1:1.618 merkezli geometrik kompozisyon)
    style_norm = style.strip().lower()
    words = [w for w in re.split(r"\s+", brand_name.strip()) if w]
    initials = "".join(w[0].upper() for w in words[:2]) or "OR"
    r_outer = 104
    r_inner = round(r_outer / GOLDEN_RATIO, 2)  # ~64.28
    fill_mode = "none" if line_style == "mono_line" else p

    if style_norm == "monogram":
        symbol_body = (
            f'<circle cx="256" cy="224" r="{r_outer}" fill="none" '
            f'stroke="{p}" stroke-width="{stroke_w}"/>'
            f'<text x="256" y="246" text-anchor="middle" font-family="Montserrat, sans-serif" '
            f'font-size="92" font-weight="800" fill="{p}">{escape(initials)}</text>'
            f'<path d="M186 286 H326" stroke="{a}" stroke-width="6" stroke-linecap="round"/>'
        )
    elif style_norm == "bauhaus":
        symbol_body = (
            f'<rect x="156" y="132" width="112" height="112" fill="{p}"/>'
            f'<circle cx="302" cy="236" r="56" fill="{s}"/>'
            f'<polygon points="172,306 256,154 340,306" fill="{a}" fill-opacity="0.92"/>'
        )
    elif style_norm == "line_art":
        symbol_body = (
            f'<circle cx="256" cy="224" r="{r_outer}" fill="none" '
            f'stroke="{p}" stroke-width="{stroke_w}"/>'
            f'<path d="M180 264 C205 162, 307 162, 332 264" fill="none" '
            f'stroke="{a}" stroke-width="{stroke_w}" stroke-linecap="round"/>'
            f'<circle cx="256" cy="188" r="22" fill="none" '
            f'stroke="{s}" stroke-width="{stroke_w}"/>'
        )
    elif style_norm == "mascot":
        symbol_body = (
            f'<path d="M174 176 L204 128 L236 168 H276 L308 128 L338 176 '
            f'C350 228 320 294 256 312 C192 294 162 228 174 176 Z" '
            f'fill="{fill_mode}" stroke="{s}" stroke-width="{stroke_w}" stroke-linejoin="round"/>'
            f'<circle cx="226" cy="218" r="12" fill="{a}"/>'
            f'<circle cx="286" cy="218" r="12" fill="{a}"/>'
            f'<path d="M236 256 Q256 274 276 256" fill="none" '
            f'stroke="{a}" stroke-width="6" stroke-linecap="round"/>'
        )
    elif style_norm == "emblem":
        symbol_body = (
            f'<polygon points="256,120 344,192 310,296 202,296 168,192" '
            f'fill="{fill_mode}" stroke="{s}" stroke-width="{stroke_w}" stroke-linejoin="round"/>'
            f'<circle cx="256" cy="224" r="{r_inner}" fill="none" '
            f'stroke="{a}" stroke-width="6"/>'
            f'<path d="M256 172 L276 224 L256 276 L236 224 Z" fill="{a}"/>'
        )
    else:  # minimalist_geometric
        symbol_body = (
            f'<circle cx="256" cy="224" r="{r_outer}" fill="{fill_mode}" '
            f'fill-opacity="0.18" stroke="{p}" stroke-width="{stroke_w}"/>'
            f'<polygon points="256,134 334,270 178,270" fill="none" '
            f'stroke="{s}" stroke-width="{stroke_w}" stroke-linejoin="round"/>'
            f'<circle cx="256" cy="224" r="{round(r_inner / GOLDEN_RATIO, 2)}" fill="{a}"/>'
        )
    main_symbol = f'<g id="layer-main_symbol" data-layer-role="main_symbol">{symbol_body}</g>'

    # 3) effect_glow
    defs_block = (
        "<defs>"
        '<radialGradient id="logo-glow-grad" cx="50%" cy="44%" r="50%">'
        f'<stop offset="0%" stop-color="{a}" stop-opacity="0.45"/>'
        f'<stop offset="65%" stop-color="{p}" stop-opacity="0.16"/>'
        f'<stop offset="100%" stop-color="{p}" stop-opacity="0"/>'
        "</radialGradient>"
        "</defs>"
    )
    effect_glow = (
        '<g id="layer-effect_glow" data-layer-role="effect_glow">'
        '<circle cx="256" cy="224" r="196" fill="url(#logo-glow-grad)"/>'
        f'<circle cx="336" cy="144" r="14" fill="{a}" fill-opacity="0.65"/>'
        "</g>"
    )

    # 4) typography
    safe_label = escape(brand_name.strip().upper()[:28])
    typography = (
        '<g id="layer-typography" data-layer-role="typography">'
        f'<text x="256" y="448" text-anchor="middle" '
        'font-family="Space Grotesk, Inter, sans-serif" '
        'font-size="34" font-weight="700" letter-spacing="4" '
        f'fill="#F8FAFC">{safe_label}</text>'
        f'<rect x="196" y="464" width="120" height="4" rx="2" fill="{a}"/>'
        "</g>"
    )

    return defs_block, {
        "outer_frame": outer_frame,
        "main_symbol": main_symbol,
        "effect_glow": effect_glow,
        "typography": typography,
    }


def _parse_json_object(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    if "```" in text:
        match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, flags=re.DOTALL)
        if match:
            text = match.group(1)
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        text = text[start : end + 1]
    parsed = json.loads(text)
    if not isinstance(parsed, dict):
        raise ValueError("AI yaniti JSON nesnesi degil.")
    return parsed


def _build_expert_prompt(
    *,
    brand_name: str,
    style: str,
    palette_hex: dict[str, str],
    frame_style: str,
    line_style: str,
) -> list[dict[str, str]]:
    system_prompt = (
        "Sen OtoResim uzman vektor logo mimarisin. "
        "512x512 viewBox icin tam 4 duzenlenebilir SVG katmani (<g>) uret. "
        "ASLA <script>, <foreignObject> veya on* niteligi kullanma. "
        "Yalnizca JSON don: "
        '{"defs": "<defs>...</defs>", "outer_frame": "<g id=\\"layer-outer_frame\\">...</g>", '
        '"main_symbol": "<g id=\\"layer-main_symbol\\">...</g>", '
        '"effect_glow": "<g id=\\"layer-effect_glow\\">...</g>", '
        '"typography": "<g id=\\"layer-typography\\">...</g>", '
        '"rationale": "..."}'
    )
    user_prompt = (
        f"Marka: {brand_name}\n"
        f"Stil: {style}\n"
        f"Cerceve: {frame_style}\n"
        f"Cizgi Stili: {line_style}\n"
        f"60-30-10 Palet: primary={palette_hex['primary']}, "
        f"secondary={palette_hex['secondary']}, accent={palette_hex['accent']}, "
        f"background={palette_hex['background']}\n"
        "Altin oran (1:1.618) ve negatif alan dengesini koru."
    )
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]


_active_proxy_client_ctx: contextvars.ContextVar[AntigravityProxyClient | None] = (
    contextvars.ContextVar("otoresim_design_theory_proxy_client", default=None)
)


@trace_call()
async def _generate_multilayer_logo_traced(
    brand_name: str,
    style: str,
    palette: dict[str, Any],
    frame_style: str = "circle",
    line_style: str = "clean",
    use_ai: bool = False,
) -> dict[str, Any]:
    """4 ayri duzenlenebilir SVG vektor katmanini izlenebilir bicimde uretir."""
    proxy_client = _active_proxy_client_ctx.get() if use_ai else None
    clean_brand = brand_name.strip() if isinstance(brand_name, str) else ""
    if not clean_brand:
        raise ValidationError(
            "Marka adi bos olamaz.",
            recovery_action="Logo olusturmak icin en az 1 karakterli marka adi girin.",
        )

    cid = get_correlation_id()
    palette_hex = _extract_palette_hexes(palette)
    det_defs, det_layers = _build_deterministic_layers(
        brand_name=clean_brand,
        style=style,
        palette_hex=palette_hex,
        frame_style=frame_style,
        line_style=line_style,
    )

    defs_block = det_defs
    layer_fragments: dict[LogoLayerId, str] = dict(det_layers)
    model_used = "deterministic-svg-engine"
    used_ai = False
    rationale = (
        f"{clean_brand} icin 60-30-10 renk dengesi ({palette_hex['primary']} / "
        f"{palette_hex['secondary']} / {palette_hex['accent']}) ve Altin Oran (1:1.618) "
        f"izgarasiyla '{style}' stilinde 4 katmanli vektor logo olusturuldu."
    )

    if proxy_client is not None:
        expert_model = get_settings().antigravity_expert_model
        try:
            completion = await proxy_client.chat_completions(
                _build_expert_prompt(
                    brand_name=clean_brand,
                    style=style,
                    palette_hex=palette_hex,
                    frame_style=frame_style,
                    line_style=line_style,
                ),
                model=expert_model,
            )
            content = completion.get("choices", [{}])[0].get("message", {}).get("content", "")
            if isinstance(content, str) and content.strip():
                ai_payload = _parse_json_object(content)
                candidate_layers: dict[LogoLayerId, str] = {}
                for layer_id, _label in _LAYER_META:
                    raw_frag = ai_payload.get(layer_id)
                    safe_frag = sanitize_svg_fragment(raw_frag) if isinstance(raw_frag, str) else ""
                    candidate_layers[layer_id] = safe_frag or det_layers[layer_id]

                raw_defs = ai_payload.get("defs")
                safe_defs = sanitize_svg_fragment(raw_defs) if isinstance(raw_defs, str) else ""
                defs_block = safe_defs or det_defs
                layer_fragments = candidate_layers
                model_used = str(completion.get("model") or expert_model)
                used_ai = True
                if isinstance(ai_payload.get("rationale"), str) and ai_payload["rationale"].strip():
                    rationale = ai_payload["rationale"].strip()
        except (ProviderError, httpx.HTTPError, ValueError, KeyError, TypeError):
            # EXPERT proxy erisilemezse veya gecersiz yanit donerse deterministik yedek kullanilir
            pass

    sanitized_defs = sanitize_svg_fragment(defs_block) or det_defs
    layers_output: list[dict[str, Any]] = []
    combined_groups: list[str] = []

    for z_index, (layer_id, layer_name) in enumerate(_LAYER_META):
        safe_group = sanitize_svg_fragment(layer_fragments[layer_id]) or sanitize_svg_fragment(
            det_layers[layer_id]
        )
        include_defs = sanitized_defs if layer_id == "effect_glow" else ""
        standalone_svg = sanitize_svg_document(
            f'<svg xmlns="{SVG_NS}" viewBox="0 0 512 512" width="512" height="512">'
            f"{include_defs}{safe_group}</svg>"
        )
        combined_groups.append(safe_group)
        layers_output.append(
            {
                "id": layer_id,
                "name": layer_name,
                "role": layer_id,
                "type": "vector",
                "zIndex": z_index,
                "visible": True,
                "locked": False,
                "opacity": 1.0,
                "svgFragment": safe_group,
                "svg": standalone_svg,
                "editableProps": {
                    "frameStyle": frame_style,
                    "lineStyle": line_style,
                    "style": style,
                    "primaryHex": palette_hex["primary"],
                    "secondaryHex": palette_hex["secondary"],
                    "accentHex": palette_hex["accent"],
                },
            }
        )

    # Z-duzeni: effect_glow arkada, ardindan outer_frame, main_symbol, typography
    z_order = ("effect_glow", "outer_frame", "main_symbol", "typography")
    by_id = {item["id"]: item["svgFragment"] for item in layers_output}
    ordered_svg_body = "".join(by_id[lid] for lid in z_order)
    combined_svg = sanitize_svg_document(
        f'<svg xmlns="{SVG_NS}" viewBox="0 0 512 512" width="512" height="512">'
        f"{sanitized_defs}{ordered_svg_body}</svg>"
    )

    return {
        "brandName": clean_brand,
        "style": style,
        "frameStyle": frame_style,
        "lineStyle": line_style,
        "modelUsed": model_used,
        "usedAi": used_ai,
        "rationale": rationale,
        "palette": palette_hex,
        "viewBox": "0 0 512 512",
        "layers": layers_output,
        "combinedSvg": combined_svg,
        "correlationId": cid,
    }


async def generate_multilayer_logo(
    brand_name: str,
    style: str,
    palette: dict[str, Any],
    frame_style: str = "circle",
    line_style: str = "clean",
    proxy_client: AntigravityProxyClient | None = None,
) -> dict[str, Any]:
    """4 ayri duzenlenebilir SVG vektor katmani (outer_frame, main_symbol, effect_glow, typography)

    olusturur; saglandiginda EXPERT proxy modelini kullanir, aksi halde deterministik uretir.
    """
    token = _active_proxy_client_ctx.set(proxy_client)
    try:
        return await _generate_multilayer_logo_traced(
            brand_name=brand_name,
            style=style,
            palette=palette,
            frame_style=frame_style,
            line_style=line_style,
            use_ai=proxy_client is not None,
        )
    finally:
        _active_proxy_client_ctx.reset(token)
