"""3 vitesli Tasarim Yonetmeni Orkestratoru (T14)."""

import base64
import json
import re
import time
from collections.abc import Awaitable, Callable
from typing import Any

import cv2
import numpy as np

from api.agent.mcp_tools import (
    build_ghost_patch,
    parse_completion_response,
    to_image_data_uri,
    to_openai_tools,
)
from api.config import get_settings
from api.core.exceptions import ProviderError
from api.core.observability import get_correlation_id, trace_call
from api.core.security import redact_secrets
from api.db.log_repository import LogRepository
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.routers.vision_router import cutout_solid_backdrop_and_refine, decode_image_bytes_to_rgba
from api.vision.layer_decomposer import encode_rgba_to_png_b64, split_graphic_into_sublayers

WsSendFn = Callable[[dict[str, Any]], Awaitable[Any]]

_DIRECTOR_SYSTEM_PROMPT = (
    "Sen OtoResim'in AI Tasarim Yonetmenisin. Kullanicinin tasarim istegini ve mevcut sahne "
    "JSON'ini analiz ederek 13 editor aracindan (tool_calls) uygun olanlari uret. "
    "60-30-10 renk dengesi, gorsel hiyerarsi ve katman temizligini gozet. "
    "KESIN KURAL: Kullanicinin istedigi her detayi eksiksiz uygula; kullanicinin acikca "
    "istemedigi hicbir ekstra cerceve, ekstra sekil, bukum efekti veya susleme katmani EKLEME. "
    "ONEMLI: Arka plan/zemin dikdortgenini HER ZAMAN ilk katman olarak (en alta) ekle; "
    "logo, ikon ve yazilari ondan sonra ust katmanlara yerlestir. "
    "TIPOGRAFI KURALI: Arial, Roboto, Montserrat, Open Sans, Helvetica gibi asiri yaygin "
    "fontlari ASLA kullanma. Markanin ruhuna uygun nadir/ozgun fontlar sec "
    "(Cinzel Decorative, Syne, Unbounded, Bricolage Grotesque, Chakra Petch, Marcellus, "
    "Fraunces, Philosopher, Cormorant Garamond, Audiowide). "
    "Arac cagirirken bile mutlaka kullaniciya ne tasarladigini 1-2 sade Turkce cumleyle acikla."
)

_RARE_DISPLAY_FONTS: tuple[str, ...] = (
    "Cinzel Decorative",
    "Marcellus",
    "Unbounded",
    "Syne",
    "Bricolage Grotesque",
    "Chakra Petch",
    "Fraunces",
    "Philosopher",
    "Cormorant Garamond",
    "Audiowide",
)

_IMAGE_GEN_KEYWORDS = (
    "logo",
    "maskot",
    "bukalemun",
    "amblem",
    "rozet",
    "armasi",
    "arması",
    "illüstrasyon",
    "illustrasyon",
    "karakter",
    "gorsel uret",
    "görsel üret",
)

_DRAW_ACTION_KEYWORDS = (
    "ciz",
    "çiz",
    "uret",
    "üret",
    "olustur",
    "oluştur",
    "tasarla",
    "yap",
)


def _is_clear_canvas_request(message: str) -> bool:
    lowered = message.strip().lower()
    ascii_norm = (
        lowered.replace("ı", "i")
        .replace("ş", "s")
        .replace("ğ", "g")
        .replace("ü", "u")
        .replace("ö", "o")
        .replace("ç", "c")
    )
    clear_phrases = (
        "tuvali temizle",
        "her seyi sil",
        "tumunu sil",
        "tum katmanlari sil",
        "hepsini sil",
        "sahneyi sifirla",
        "tuvali sifirla",
        "clear canvas",
        "reset canvas",
        "delete all layers",
    )
    return any(phrase in ascii_norm for phrase in clear_phrases)


_META_DRAW_PHRASE_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\bbu\s+tarifi\s+(?:şimdi|simdi|hemen)?\s*"
        r"(?:tuvale\s+)?(?:çiz|ciz|uygula|üret|uret)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\b(?:şimdi|simdi|hemen)\s+tuvale\s+(?:çiz|ciz|uygula)\b", re.IGNORECASE),
    re.compile(r"\b(?:bu|şu|su)\s+tarifi\b", re.IGNORECASE),
    re.compile(r"\btuvale\s+(?:çiz|ciz|uygula)\b", re.IGNORECASE),
    re.compile(r"\b(?:tekrar|yeniden)\s+dene\b", re.IGNORECASE),
    re.compile(r"\btarif(?:i|ini|ine)?\b", re.IGNORECASE),
)

_CULINARY_PATTERN = re.compile(
    r"\b(?:yemek|aşçı|asci|mutfak|restoran|lokanta|çorba|corba|pasta|"
    r"fırın|firin|kahve|cafe|kafe|chef|kitchen|food|soup)\b",
    re.IGNORECASE,
)

_VERBOSE_COLOR_LINE_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"Ana Ton\s*\(Ortalama\)\s*:?", re.IGNORECASE),
    re.compile(r"\bRGB\s*:\s*\d+\s*,\s*\d+\s*,\s*\d+", re.IGNORECASE),
    re.compile(r"\bCMYK\s*:\s*\d+%?\s*,\s*\d+%?\s*,\s*\d+%?\s*,\s*\d+%?", re.IGNORECASE),
    re.compile(r"\bHSL\s*:\s*\d+°?\s*,\s*\d+%?\s*,\s*\d+%?", re.IGNORECASE),
)

_BRAND_TYPO_FIXES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bkul[uü]{1,3}b[uü]{1,2}\b", re.IGNORECASE), "Kulübü"),
    (re.compile(r"\bmasabasi\b", re.IGNORECASE), "Masabaşı"),
)

_ART_DIRECTOR_SPEC_SYSTEM_PROMPT = (
    "Sen OtoResim'in Bas Sanat Yonetmeni ve Prompt Muhendisisin. "
    "Tum konusma gecmisini (hem asistanin sundugu ve kullanicinin sectigi konsepti "
    "hem kullanicinin son tercihlerini) dikkatlice oku ve "
    "SADECE gecerli tek bir JSON nesnesi don.\n"
    "KESIN KURALLAR:\n"
    "1. SIFIR ISTENMEYEN EKSTRA: Kullanicinin acikca istedigi TUM gorsel ozellikleri "
    "(orn. minimal, bukalemun, M harfi formu, altigen kuyruk, altin sarisi #E8B204, "
    "koyu kahverengi zemin #231710) imagePromptEn icine tam ve acik Ingilizceyle isle. "
    "Kullanicinin ISTEMEDIGI hicbir ekstra nesneyi (oyun tahtasi, zar, piyon/meeple, masa, "
    "kart, suslu cerceve, manzara) EKLEME; bunlari negativePromptEn icinde yasakla.\n"
    "2. PARCA SEKLI != DIS CERCEVE: 'kuyrugu altigen olsun' gibi oznenin bir parcasina ait sekil "
    "isteklerinde wantOuterFrame KESINLIKLE false olmali; sekli imagePromptEn icinde "
    "oznenin parcasi olarak tarif et. wantOuterFrame yalnizca kullanici acikca dis cerceve, "
    "rozet veya kalkan istediyse true olsun.\n"
    "3. MONOGRAM / HARF ENTEGRASYONU: Kullanici ikonda harf formu istediyse (orn. 'M harfine "
    "benzer') allowMonogramLetters=true ve monogramLetters='M' yap; harf formunu siluete "
    "entegre et (yine de tam marka kelimesini veya sloganini gorsel icine yazma).\n"
    "4. MINIMAL VEKTOR: Kullanici minimal/basit logo istediyse isMinimalVector=true yap ve "
    "cizgi film/detayli sahne yerine duz, temiz geometrik vektor amblem tarif et.\n"
    "5. MARKA YAZISI VE BUKUM: Marka adindaki bariz yazim surcmelerini duzelt "
    "(orn. 'Masabasi kuluubu' -> 'Masabasi Kulubu'). Marka adi yoksa brandTitle='' ve "
    "includeBrandText=false yap (ASLA 'OTO RESIM' uydurma). wantTextWarp yalnizca kullanici "
    "acikca kavis/yay/bukum istediyse true olsun.\n"
    "JSON anahtarlari: "
    '{"imagePromptEn": str, "negativePromptEn": str, "allowMonogramLetters": bool, '
    '"monogramLetters": str, "isMinimalVector": bool, "bgHex": "#RRGGBB", '
    '"accentHex": "#RRGGBB", "brandTitle": str, "includeBrandText": bool, '
    '"wantOuterFrame": bool, "outerFrameShape": "hexagon"|"circle"|"none", '
    '"wantTextWarp": bool, "fontFamily": str}.'
)

_BRAND_STOP_WORDS: frozenset[str] = frozenset(
    {
        "ben",
        "bir",
        "bu",
        "şu",
        "su",
        "minimal",
        "modern",
        "yeni",
        "güzel",
        "guzel",
        "oto",
        "otoresim",
        "oto resim",
        "yeni otoresim projesi",
    }
)


def _is_culinary_context(text: str) -> bool:
    return bool(_CULINARY_PATTERN.search(text or ""))


def _turkish_upper(text: str) -> str:
    return text.replace("i", "İ").replace("ı", "I").upper()


def _normalize_brand_title(raw_title: str) -> str:
    cleaned = re.sub(r"\s+", " ", raw_title).strip()
    if not cleaned:
        return ""
    for pat, replacement in _BRAND_TYPO_FIXES:
        cleaned = pat.sub(replacement, cleaned)
    return cleaned


def _clean_verbose_color_specs(text: str) -> str:
    cleaned = text
    for pat in _VERBOSE_COLOR_LINE_PATTERNS:
        cleaned = pat.sub(" ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _detect_monogram_letter(text: str) -> str:
    m_quoted = re.search(
        r"""['"]([A-Za-zÇĞİÖŞÜçğıöşü])['"]\s*(?:harf(?:i|ine|ini|li|inden|iyle)?|hafine)""",
        text,
        re.IGNORECASE,
    )
    if m_quoted:
        return _turkish_upper(m_quoted.group(1))
    m_letter = re.search(
        r"(?:^|[\s(])([A-Za-zÇĞİÖŞÜçğıöşü])\s+(?:harf(?:i|ine|ini|li|inden|iyle)?|hafine)\b",
        text,
        re.IGNORECASE,
    )
    if m_letter:
        return _turkish_upper(m_letter.group(1))
    return ""


def _detect_outer_frame_request(text: str) -> tuple[bool, str]:
    lowered = text.lower()
    frame_phrases = (
        "dış çerçeve",
        "dis cerceve",
        "çerçeve içinde",
        "cerceve icinde",
        "çerçeve olsun",
        "cerceve olsun",
        "çerçeveli",
        "cerceveli",
        "altıgen çerçeve",
        "altigen cerceve",
        "daire çerçeve",
        "kalkan çerçeve",
        "rozet çerçeve",
        "rozet içinde",
        "border frame",
        "outer frame",
    )
    if not any(phrase in lowered for phrase in frame_phrases):
        return False, "none"
    if any(k in lowered for k in ("altıgen", "altigen", "hexagon", "kalkan")):
        return True, "hexagon"
    return True, "circle"


def _detect_text_warp_request(text: str) -> bool:
    lowered = text.lower()
    return any(
        k in lowered
        for k in ("kavis", "yay büküm", "yay bukum", "yay şeklinde", "eğri yazı", "arc", "warp")
    )


def _derive_harmonized_frame_fill(bg_hex: str) -> str:
    h = bg_hex.lstrip("#")
    if len(h) != 6:
        return "#2A1F18"
    try:
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    except ValueError:
        return "#2A1F18"
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    delta = 18 if luma < 128 else -20
    nr = max(0, min(255, r + delta))
    ng = max(0, min(255, g + delta))
    nb = max(0, min(255, b + delta))
    return f"#{nr:02X}{ng:02X}{nb:02X}"


def _strip_meta_draw_commands(text: str, *, keep_tarif_word: bool = False) -> str:
    cleaned = text
    for pattern in _META_DRAW_PHRASE_PATTERNS:
        if keep_tarif_word and "tarif" in pattern.pattern:
            continue
        cleaned = pattern.sub(" ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,.;:-\n\t")
    return cleaned


def _collect_substantive_user_context(
    history: list[dict[str, str]] | None,
    message: str,
) -> str:
    """Tekrar eden meta-komutlari dislayip kullanicinin gercek tasarim tarifini toplar."""
    raw_user_turns: list[str] = []
    if isinstance(history, list):
        for item in history[-30:]:
            if not isinstance(item, dict) or item.get("role") != "user":
                continue
            content = str(item.get("content") or "").strip()
            if content:
                raw_user_turns.append(content)
    if message.strip():
        raw_user_turns.append(message.strip())

    has_culinary = _is_culinary_context(" ".join(raw_user_turns))

    substantive_parts: list[str] = []
    seen_norm: set[str] = set()
    for turn in raw_user_turns:
        cleaned = _clean_verbose_color_specs(
            _strip_meta_draw_commands(turn, keep_tarif_word=has_culinary)
        )
        if not cleaned or len(cleaned) < 4:
            continue
        norm = cleaned.lower()
        if norm in seen_norm:
            continue
        seen_norm.add(norm)
        substantive_parts.append(cleaned)

    if not substantive_parts:
        return "modern geometric brand emblem icon, minimalist clean vector symbol"

    joined = " | ".join(substantive_parts)
    hints: list[str] = []
    j_lower = joined.lower()
    monogram = _detect_monogram_letter(joined)
    if "bukalemun" in j_lower:
        hints.append("minimalist geometric chameleon mascot")
    if any(
        k in j_lower for k in ("masa başında", "basa başında", "masa basinda", "masada", "masa")
    ):
        if monogram and any(k in j_lower for k in ("örtü", "ortu")):
            hints.append(
                f"minimal geometric table with table-cloth forming a clean '{monogram}' silhouette"
            )
        else:
            hints.append("minimal geometric table silhouette")
    if "altıgen" in j_lower or "altigen" in j_lower:
        if "kuyru" in j_lower:
            hints.append("chameleon tail subtly shaped as a geometric hexagon")
    if any(k in j_lower for k in ("minimal", "basit", "sade")):
        hints.append("flat minimalist geometric vector mark, no extra clutter")
    if monogram:
        hints.append(f"subtle '{monogram}' letterform monogram integration")
    if hints:
        return f"{joined} ({', '.join(hints)})"
    return joined


_CLARIFICATION_DECISION_HINTS = (
    "olsun",
    "olacak",
    "olucak",
    "şeklinde",
    "seklinde",
    "oturan",
    "andıran",
    "andiran",
    "gibi",
    "tercihi",
)

_PURE_EDIT_ONLY_HINTS = (
    "60-30-10",
    "kenar ışığı",
    "kenar isigi",
    "yay büküm",
    "yay bukum",
    "yazıyı büyüt",
    "yaziyi buyut",
    "kompozisyonu",
)


def _should_generate_image_asset(
    message: str,
    mode: str,
    history: list[dict[str, str]] | None,
    *,
    layer_count: int = 0,
) -> bool:
    lowered = message.strip().lower()
    combined = lowered
    if isinstance(history, list):
        user_turns = [
            str(h.get("content") or "").lower()
            for h in history[-24:]
            if isinstance(h, dict) and h.get("role") == "user"
        ]
        fallback_recent = [str(h.get("content") or "").lower() for h in history[-8:]]
        recent = " ".join(user_turns[-12:] if user_turns else fallback_recent)
        combined = f"{recent} {lowered}"

    has_draw_action = any(k in lowered for k in _DRAW_ACTION_KEYWORDS)
    has_visual_subject = mode in ("logo", "character") or any(
        k in combined for k in _IMAGE_GEN_KEYWORDS
    )
    if has_draw_action:
        return has_visual_subject

    is_pure_edit = any(k in lowered for k in _PURE_EDIT_ONLY_HINTS)
    if is_pure_edit and layer_count > 0:
        return False

    has_history = isinstance(history, list) and len(history) > 0
    has_decision_phrase = any(k in lowered for k in _CLARIFICATION_DECISION_HINTS)
    if has_history and has_visual_subject and (layer_count == 0 or has_decision_phrase):
        return True
    return False


def _pick_rare_font_for_context(context_text: str) -> str:
    lowered = context_text.lower()
    if any(
        k in lowered for k in ("resmi", "kurumsal", "klasik", "saray", "kulup", "kulüb", "oyun")
    ):
        return "Cinzel Decorative"
    if any(k in lowered for k in ("bilim", "teknoloji", "siber", "oyuncu", "espor")):
        return "Chakra Petch"
    if any(k in lowered for k in ("minimal", "modern", "geometrik")):
        return "Unbounded"
    return _RARE_DISPLAY_FONTS[0]


def _extract_primary_hex_from_text(text: str, fallback: str = "#E8B204") -> str:
    m = re.search(r"#([0-9a-fA-F]{6})\b", text)
    return f"#{m.group(1).upper()}" if m else fallback


def _extract_brand_title_from_text(text: str, scene_brand_name: str = "") -> str:
    patterns = (
        r"(?:bu|marka(?:\s+adı)?(?:\s*[:=])?)\s+"
        r"([A-Za-zÇĞİÖŞÜçğıöşü0-9]+(?:\s+[A-Za-zÇĞİÖŞÜçğıöşü0-9]+){0,2})\s+"
        r"(?:adında|isimli)",
        r"(?:bu|marka(?:\s+adı)?(?:\s*[:=])?)\s+"
        r"([A-Za-zÇĞİÖŞÜçğıöşü0-9]+(?:\s+[A-Za-zÇĞİÖŞÜçğıöşü0-9]+){0,2})\s+"
        r"kul[uü]{1,3}b[uü]{1,2}",
        r"marka\s+adı\s*[:=]\s*['\"]?([A-Za-zÇĞİÖŞÜçğıöşü0-9]+(?:\s+[A-Za-zÇĞİÖŞÜçğıöşü0-9]+){0,2})['\"]?",
    )
    for pat in patterns:
        m = re.search(pat, text, re.IGNORECASE)
        if m and m.group(1).strip():
            candidate = _normalize_brand_title(m.group(1).strip())
            if candidate.lower() not in _BRAND_STOP_WORDS and len(candidate) >= 2:
                return candidate

    cleaned_scene_brand = _normalize_brand_title(scene_brand_name)
    if cleaned_scene_brand and cleaned_scene_brand.lower() not in _BRAND_STOP_WORDS:
        return cleaned_scene_brand
    return ""


def _find_existing_subject_layer(safe_scene: dict[str, Any]) -> dict[str, Any] | None:
    layers = safe_scene.get("layers")
    if not isinstance(layers, list):
        return None
    for lyr in reversed(layers):
        if not isinstance(lyr, dict):
            continue
        if not lyr.get("visible", True):
            continue
        if lyr.get("type") != "raster":
            continue
        role = str(lyr.get("semanticRole") or "").lower()
        if role in ("background", "backdrop"):
            continue
        data = lyr.get("data") if isinstance(lyr.get("data"), dict) else {}
        if data.get("imageB64") or data.get("dataUri") or data.get("rgbaB64"):
            return lyr
    return None


def _find_existing_layer_by_role(
    safe_scene: dict[str, Any],
    *,
    role: str,
    layer_type: str | None = None,
) -> dict[str, Any] | None:
    layers = safe_scene.get("layers")
    if not isinstance(layers, list):
        return None
    for lyr in layers:
        if not isinstance(lyr, dict):
            continue
        if str(lyr.get("semanticRole") or "").lower() == role:
            return lyr
        if layer_type and lyr.get("type") == layer_type:
            return lyr
    return None


def _decode_layer_rgba_and_ref_png(
    layer: dict[str, Any],
    backdrop_rgb: tuple[int, int, int] = (229, 231, 235),
) -> tuple[np.ndarray, bytes] | None:
    data = layer.get("data") if isinstance(layer.get("data"), dict) else {}
    raw_val = str(data.get("imageB64") or data.get("rgbaB64") or data.get("dataUri") or "").strip()
    if not raw_val:
        return None
    if raw_val.startswith("data:") and "," in raw_val:
        raw_val = raw_val.split(",", 1)[1].strip()
    try:
        raw_bytes = base64.b64decode(raw_val)
    except Exception:
        return None
    rgba = decode_image_bytes_to_rgba(raw_bytes)
    if rgba is None:
        return None

    alpha_f = (rgba[:, :, 3:4].astype(np.float32)) / 255.0
    bg_arr = np.array(backdrop_rgb, dtype=np.float32).reshape((1, 1, 3))
    comp_rgb = np.clip(
        rgba[:, :, :3].astype(np.float32) * alpha_f + bg_arr * (1.0 - alpha_f),
        0,
        255,
    ).astype(np.uint8)
    ok, png_buf = cv2.imencode(".png", cv2.cvtColor(comp_rgb, cv2.COLOR_RGB2BGR))
    if not ok:
        return None
    return rgba, png_buf.tobytes()


def _is_decompose_only_request(message: str) -> bool:
    lowered = message.strip().lower()
    wants_decompose = any(
        k in lowered
        for k in (
            "katmanlara ayır",
            "katmanlara ayir",
            "parçalara ayır",
            "parcalara ayir",
            "parçalı",
            "parcali",
            "ayrı katman",
            "ayri katman",
        )
    )
    if not wants_decompose:
        return False
    wants_new_look = any(
        k in lowered
        for k in ("kahverengi", "rengi", "dönük", "bak", "açı", "aci", "ekle", "değiş", "degis")
    )
    return not wants_new_look


def _wants_brown_in_logo_separate_from_bg(text: str) -> bool:
    lowered = text.lower()
    if not any(k in lowered for k in ("kahverengi", "kahve rengi")):
        return False
    return any(
        k in lowered
        for k in (
            "logoda",
            "logoya",
            "sadece arkaplan",
            "arka plandan ayrı",
            "arkaplandan ayrı",
            "arkaplandan ayri",
            "karışımı",
            "karisimi",
            "kahverengi detay",
        )
    )


def _resolve_bg_hex_from_text(text: str) -> str:
    lowered = text.lower()
    if _wants_brown_in_logo_separate_from_bg(lowered):
        return "#121318"
    if any(k in lowered for k in ("açık", "acik", "krem", "beyaz zemin")):
        return "#F8FAFC"
    if any(
        k in lowered
        for k in (
            "koyu kahverengi",
            "kahverengi",
            "kahve rengi",
            "daha sıcak",
            "daha sicak",
            "sıcak renk",
            "sicak renk",
            "kehribar",
            "hardal",
        )
    ):
        return "#231710"
    if any(k in lowered for k in ("siyah zemin", "simsiyah", "mat siyah")):
        return "#0A0A0A"
    if any(k in lowered for k in ("lacivert", "gece mavisi")):
        return "#0F172A"
    return "#141418"


def _build_deterministic_design_spec(
    *,
    full_context_text: str,
    safe_scene: dict[str, Any],
) -> dict[str, Any]:
    scene_primary_hex = str(safe_scene.get("primaryHex") or "").strip()
    has_valid_scene_hex = bool(re.match(r"^#[0-9a-fA-F]{6}$", scene_primary_hex))
    fallback_hex = scene_primary_hex.upper() if has_valid_scene_hex else "#E8B204"

    accent_hex = _extract_primary_hex_from_text(full_context_text, fallback_hex)
    bg_hex = _resolve_bg_hex_from_text(full_context_text)
    brand_title = _extract_brand_title_from_text(
        full_context_text,
        scene_brand_name=str(safe_scene.get("brandName") or ""),
    )
    rare_font = _pick_rare_font_for_context(full_context_text)
    monogram = _detect_monogram_letter(full_context_text)
    want_frame, frame_shape = _detect_outer_frame_request(full_context_text)
    want_warp = _detect_text_warp_request(full_context_text)
    is_minimal = any(
        k in full_context_text.lower() for k in ("minimal", "basit", "sade", "temiz vektör")
    )
    wants_no_text = any(
        k in full_context_text.lower()
        for k in ("yazısız", "yazisiz", "metinsiz", "sadece simge", "sadece ikon")
    )

    neg_parts: list[str] = []
    if not _is_culinary_context(full_context_text):
        neg_parts.append("food, soup, cooking recipes, chefs, kitchens, painter easels")
    wants_table = any(
        k in full_context_text.lower()
        for k in ("masa başında", "basa başında", "masa basinda", "masada", "masa", "örtü", "ortu")
    )
    if is_minimal:
        if wants_table:
            neg_parts.append(
                "dice, pawns, meeples, playing cards, game grid squares, "
                "cartoon clutter, 3D realistic textures"
            )
        else:
            neg_parts.append(
                "board game table, dice, pawns, meeple pieces, cartoon scene, "
                "cluttered background, 3D textures"
            )

    return {
        "imagePromptEn": full_context_text[:2200],
        "negativePromptEn": ", ".join(neg_parts),
        "allowMonogramLetters": bool(monogram),
        "monogramLetters": monogram,
        "isMinimalVector": is_minimal,
        "bgHex": bg_hex,
        "accentHex": accent_hex,
        "brandTitle": brand_title,
        "includeBrandText": bool(brand_title) and not wants_no_text,
        "wantOuterFrame": want_frame,
        "outerFrameShape": frame_shape,
        "wantTextWarp": want_warp,
        "fontFamily": rare_font,
    }


def _split_generated_image_into_layers(
    image_bytes: bytes,
    *,
    target_x: int,
    target_y: int,
    target_size: int,
    brand_title: str,
) -> list[dict[str, Any]]:
    """Uretilen gorseli seffaf arka planli, ayri secilebilir parcali katmanlara boler."""
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    decoded = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    if decoded is None or decoded.ndim < 2:
        return []

    if decoded.ndim == 2:
        rgba = cv2.cvtColor(decoded, cv2.COLOR_GRAY2RGBA)
    elif decoded.shape[2] == 3:
        rgba = cv2.cvtColor(decoded, cv2.COLOR_BGR2RGBA)
    else:
        rgba = cv2.cvtColor(decoded, cv2.COLOR_BGRA2RGBA)

    img_h, img_w = rgba.shape[:2]
    if img_h < 8 or img_w < 8:
        return []

    rgb = rgba[:, :, :3].astype(np.float32)
    alpha = rgba[:, :, 3]
    if np.any(alpha == 0) and np.any(alpha > 0):
        fg_mask = (alpha > 16).astype(np.uint8)
    else:
        border_pixels = np.concatenate(
            [rgb[0, :, :], rgb[-1, :, :], rgb[:, 0, :], rgb[:, -1, :]],
            axis=0,
        )
        bg_median = np.median(border_pixels, axis=0)
        dist = np.linalg.norm(rgb - bg_median, axis=2)
        fg_mask = (dist > 26.0).astype(np.uint8)

    # Kucuk harf/parca bosluklarini yatayda hafifce birlestirerek anlamli bloklar olustur
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(5, img_w // 48), 5))
    grouped = cv2.dilate(fg_mask, kernel, iterations=1)
    num_labels, labels_map, stats, _ = cv2.connectedComponentsWithStats(grouped, connectivity=8)

    total_area = img_h * img_w
    min_area = max(32, int(0.002 * total_area))
    components: list[tuple[int, int, int, int, int, int]] = []
    for idx in range(1, num_labels):
        area = int(stats[idx, cv2.CC_STAT_AREA])
        if area < min_area:
            continue
        x = int(stats[idx, cv2.CC_STAT_LEFT])
        y = int(stats[idx, cv2.CC_STAT_TOP])
        w = int(stats[idx, cv2.CC_STAT_WIDTH])
        h = int(stats[idx, cv2.CC_STAT_HEIGHT])
        components.append((area, idx, x, y, w, h))

    if len(components) <= 1:
        # Tek bloksa bile arka plani seffaflastirilmis temiz RGBA katmani uret
        clean_rgba = rgba.copy()
        clean_rgba[fg_mask == 0, 3] = 0
        clean_b64 = encode_rgba_to_png_b64(clean_rgba)
        return [
            {
                "commandId": "layer.create",
                "params": {
                    "name": f"{brand_title or 'AI'} Ana Tasarım",
                    "type": "raster",
                    "semanticRole": "subject",
                    "x": target_x,
                    "y": target_y,
                    "width": target_size,
                    "height": target_size,
                    "data": {
                        "width": target_size,
                        "height": target_size,
                        "imageB64": clean_b64,
                        "mimeType": "image/png",
                        "dataUri": f"data:image/png;base64,{clean_b64}",
                    },
                },
            }
        ]

    # En buyuk ilk 8 parcayi al, yukaridan asagiya veya alana gore sirala
    components.sort(key=lambda c: c[0], reverse=True)
    selected = components[:8]
    selected.sort(key=lambda c: c[3])

    scale_x = target_size / float(img_w)
    scale_y = target_size / float(img_h)
    layer_cmds: list[dict[str, Any]] = []
    for part_num, (area, comp_idx, bx, by, bw, bh) in enumerate(selected, start=1):
        crop_rgba = rgba[by : by + bh, bx : bx + bw].copy()
        comp_mask = (labels_map[by : by + bh, bx : bx + bw] == comp_idx) & (
            fg_mask[by : by + bh, bx : bx + bw] > 0
        )
        crop_rgba[~comp_mask, 3] = 0
        if not np.any(crop_rgba[:, :, 3] > 0):
            continue
        crop_b64 = encode_rgba_to_png_b64(crop_rgba)
        out_x = int(round(target_x + bx * scale_x))
        out_y = int(round(target_y + by * scale_y))
        out_w = max(8, int(round(bw * scale_x)))
        out_h = max(8, int(round(bh * scale_y)))
        is_main = area == selected[0][0] or (bw * bh > 0.2 * total_area)
        role_label = "Ana Amblem" if is_main else f"Parça {part_num}"
        layer_cmds.append(
            {
                "commandId": "layer.create",
                "params": {
                    "name": f"{brand_title or 'Logo'} · {role_label}",
                    "type": "raster",
                    "semanticRole": "subject" if part_num == 1 else "accent_part",
                    "x": out_x,
                    "y": out_y,
                    "width": out_w,
                    "height": out_h,
                    "data": {
                        "width": out_w,
                        "height": out_h,
                        "imageB64": crop_b64,
                        "mimeType": "image/png",
                        "dataUri": f"data:image/png;base64,{crop_b64}",
                    },
                },
            }
        )
    return layer_cmds


_DISCOVER_SYSTEM_PROMPT = (
    "Sen OtoResim'in AI Tasarim Danismanisin. Kullanici henuz fikir/oneri soruyor veya tasarim "
    "yonunu netlestiriyor. Tuvale HENUZ katman ekleme (arac cagirma). "
    "Kullanicinin verdigi marka adi, renk veya konuyu dikkate alarak:\n"
    "1) 2-3 kisa, somut tasarim yaklasimi oner.\n"
    "2) Uretmeden once netlestirmek icin 2-3 kisa soru sor "
    "(orn. ikon/simge tercihi, zemin mi vurgu mu, yazi stili).\n"
    "Yanitini sade Turkce maddelerle yaz."
)

_INTENT_SYSTEM_PROMPT = (
    "Kullanici isteginin niyetini ve karmasikligini siniflandir. "
    "Eger kullanici 'nasil yapabilirim', 'ne onerirsin', 'fikir ver', 'hangi stil' "
    "gibi oneri/kesif soruyorsa intent='advice_discover' sec. "
    "Dogrudan tuvalde cizim/duzenleme istiyorsa 'edit' sec. "
    'Sadece JSON don: {"intent": "advice_discover"|"edit"|"qa"|"chat", '
    '"complexity": "routine"|"complex"}.'
)

_ADVICE_HINTS = (
    "nasil",
    "nasıl",
    "oneri",
    "öneri",
    "onerir",
    "önerir",
    "fikir",
    "tavsiye",
    "ne yapabilirim",
    "hangisi",
    "secenek",
    "seçenek",
)

_DIRECT_EXEC_HINTS = (
    "simdi ciz",
    "şimdi çiz",
    "tuvale ekle",
    "uygula",
    "hemen uret",
    "hemen üret",
)


def _is_advice_discovery_request(message: str, intent_info: dict[str, Any]) -> bool:
    if intent_info.get("intent") == "advice_discover":
        return True
    lowered = message.strip().lower()
    if any(hint in lowered for hint in _DIRECT_EXEC_HINTS):
        return False
    return any(hint in lowered for hint in _ADVICE_HINTS)


def _build_clarification_options(message: str) -> list[dict[str, str]]:
    lowered = message.lower()
    is_logo = any(k in lowered for k in ("logo", "marka", "amblem", "kulup", "kulüb"))
    if is_logo:
        return [
            {
                "label": "Koyu zemin + Altın vurgu",
                "promptText": (
                    "Verdiğim ana rengi koyu lacivert/antrasit zemin üzerinde ana logo "
                    "ve vurgu rengi olarak kullan, minimalist geometrik taslak üret."
                ),
            },
            {
                "label": "Açık zemin + Sıcak amblem",
                "promptText": (
                    "Açık krem zemin üzerinde verdiğim ana renkle temiz vektör "
                    "rozet/amblem taslağı üret."
                ),
            },
            {
                "label": "Simge + Tipografi odaklı",
                "promptText": (
                    "Minimalist bir simge ve net başlık tipografisiyle "
                    "4 katmanlı modern logo taslağı oluştur."
                ),
            },
        ]
    return [
        {
            "label": "Minimalist taslak üret",
            "promptText": "Konuştuğumuz önerilere göre minimalist bir taslak üret.",
        },
        {
            "label": "Yüksek kontrastlı palet",
            "promptText": (
                "60-30-10 yüksek kontrastlı renk paletiyle yeni bir kompozisyon taslağı hazırla."
            ),
        },
    ]


_VERIFY_SYSTEM_PROMPT = (
    "Uygulanan tasarim yamasindan sonraki tuval goruntusunu incele. "
    'Kisaca dogrulama sonucu don: {"ok": true|false, "notes": "..."}.'
)


class DesignDirectorOrchestrator:
    """Light niyet kontrolu -> Fast/Smart/Expert yonlendirmeli AI Tasarim Yonetmeni."""

    def __init__(
        self,
        proxy_client: AntigravityProxyClient | None = None,
        log_repo: LogRepository | None = None,
    ) -> None:
        self._log_repo = log_repo or LogRepository()
        self._proxy_client = proxy_client or AntigravityProxyClient(log_repo=self._log_repo)

    def _resolve_gear_models(self, model_overrides: dict[str, str] | None) -> dict[str, str]:
        settings = get_settings()
        overrides = model_overrides or {}
        return {
            "light": overrides.get("light") or settings.antigravity_light_model,
            "fast": overrides.get("fast") or settings.antigravity_fast_model,
            "smart": overrides.get("smart") or settings.antigravity_smart_model,
            "expert": overrides.get("expert") or settings.antigravity_expert_model,
            "execution": overrides.get("execution", ""),
        }

    async def _synthesize_design_spec(
        self,
        *,
        history: list[dict[str, str]] | None,
        message: str,
        full_context_text: str,
        safe_scene: dict[str, Any],
        model: str,
    ) -> dict[str, Any]:
        """Tum sohbeti okuyarak sifir-ekstra tasarim spesifikasyonu uretir."""
        det_spec = _build_deterministic_design_spec(
            full_context_text=full_context_text,
            safe_scene=safe_scene,
        )

        convo_lines: list[str] = []
        if isinstance(history, list):
            for item in history[-24:]:
                if not isinstance(item, dict):
                    continue
                role = item.get("role")
                raw_content = str(item.get("content") or "").strip()
                if role in ("user", "assistant") and raw_content:
                    cleaned_msg = _clean_verbose_color_specs(raw_content)
                    convo_lines.append(f"[{role.upper()}]: {cleaned_msg[:900]}")
        if message.strip():
            convo_lines.append(f"[USER]: {_clean_verbose_color_specs(message.strip())[:900]}")

        convo_block = "\n".join(convo_lines)
        scene_brand = str(safe_scene.get("brandName") or "").strip()
        try:
            resp = await self._proxy_client.chat_completions(
                [
                    {"role": "system", "content": _ART_DIRECTOR_SPEC_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": (
                            f"Mod: {safe_scene.get('mode', 'free')} | "
                            f"Panel Marka Adi: {scene_brand or '(yok)'}\n"
                            f"Konusma Gecmisi:\n{convo_block}"
                        ),
                    },
                ],
                model=model,
            )
        except ProviderError:
            return det_spec

        choices = resp.get("choices")
        if not isinstance(choices, list) or not choices:
            return det_spec
        msg_obj = choices[0].get("message", {}) if isinstance(choices[0], dict) else {}
        content = str(msg_obj.get("content") or "").strip()
        if not content:
            return det_spec

        # Kod blogu icindeyse JSON'u cikar
        json_match = re.search(r"\{[\s\S]*\}", content)
        if not json_match:
            return det_spec
        try:
            parsed = json.loads(json_match.group(0))
        except ValueError:
            return det_spec
        if not isinstance(parsed, dict) or not parsed.get("imagePromptEn"):
            return det_spec

        merged = dict(det_spec)
        llm_prompt = str(parsed.get("imagePromptEn") or "").strip()
        if llm_prompt:
            merged["imagePromptEn"] = llm_prompt[:2200]
        llm_neg = str(parsed.get("negativePromptEn") or "").strip()
        if llm_neg:
            merged["negativePromptEn"] = (
                f"{llm_neg}, {det_spec['negativePromptEn']}".strip(", ")
                if det_spec["negativePromptEn"]
                else llm_neg
            )

        if isinstance(parsed.get("allowMonogramLetters"), bool):
            merged["allowMonogramLetters"] = (
                parsed["allowMonogramLetters"] or det_spec["allowMonogramLetters"]
            )
        llm_mono = str(parsed.get("monogramLetters") or "").strip()
        if llm_mono and len(llm_mono) <= 4:
            merged["monogramLetters"] = _turkish_upper(llm_mono)

        if isinstance(parsed.get("isMinimalVector"), bool):
            merged["isMinimalVector"] = parsed["isMinimalVector"] or det_spec["isMinimalVector"]

        for key in ("bgHex", "accentHex"):
            val = str(parsed.get(key) or "").strip()
            if re.match(r"^#[0-9a-fA-F]{6}$", val):
                merged[key] = val.upper()

        llm_brand = _normalize_brand_title(str(parsed.get("brandTitle") or ""))
        if llm_brand and llm_brand.lower() not in _BRAND_STOP_WORDS:
            merged["brandTitle"] = llm_brand
        if isinstance(parsed.get("includeBrandText"), bool):
            merged["includeBrandText"] = parsed["includeBrandText"] and bool(merged["brandTitle"])

        # Kullanici acikca cerceve veya bukum istemediyse LLM tek basina ekstra katman uydurmasin
        merged["wantOuterFrame"] = bool(det_spec["wantOuterFrame"])
        if merged["wantOuterFrame"] and parsed.get("outerFrameShape") in ("hexagon", "circle"):
            merged["outerFrameShape"] = str(parsed["outerFrameShape"])
        merged["wantTextWarp"] = bool(det_spec["wantTextWarp"])

        llm_font = str(parsed.get("fontFamily") or "").strip()
        if llm_font and llm_font in _RARE_DISPLAY_FONTS:
            merged["fontFamily"] = llm_font
        return merged

    async def _classify_intent(
        self,
        *,
        message: str,
        layer_count: int,
        light_model: str,
    ) -> dict[str, Any]:
        """Light model ile hizli niyet ve karmasiklik kontrolu yapar; hatada guvenli geri duser."""
        fallback = {
            "intent": "edit",
            "complexity": "complex" if layer_count >= 5 else "routine",
        }
        try:
            resp = await self._proxy_client.chat_completions(
                [
                    {"role": "system", "content": _INTENT_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": f"Katman sayisi: {layer_count}\nIstek: {message[:500]}",
                    },
                ],
                model=light_model,
            )
        except ProviderError:
            return fallback

        choices = resp.get("choices")
        if not isinstance(choices, list) or not choices:
            return fallback
        msg = choices[0].get("message", {}) if isinstance(choices[0], dict) else {}
        content = str(msg.get("content") or "").strip()
        try:
            parsed = json.loads(content)
            if isinstance(parsed, dict):
                return {
                    "intent": str(parsed.get("intent") or "edit"),
                    "complexity": str(parsed.get("complexity") or fallback["complexity"]),
                }
        except ValueError:
            if "complex" in content.lower():
                return {"intent": "edit", "complexity": "complex"}
        return fallback

    def _select_execution_model(
        self,
        *,
        gears: dict[str, str],
        layer_count: int,
        deep_think: bool,
        intent_info: dict[str, Any],
    ) -> str:
        if gears.get("execution"):
            return gears["execution"]
        if deep_think:
            return gears["expert"]
        if layer_count >= 5 or intent_info.get("complexity") == "complex":
            return gears["smart"]
        return gears["fast"]

    async def _log_ai_fallback(
        self,
        *,
        cid: str,
        model_name: str,
        task_type: str,
        prompt_summary: str,
        latency_ms: float,
        success: bool,
    ) -> None:
        """Proxy istemcisi kendi loglayicisina sahip degilse AIRequestLog kaydini yazar."""
        if getattr(self._proxy_client, "_log_repo", None) is None and self._log_repo is not None:
            await self._log_repo.write_ai_request(
                correlation_id=cid,
                provider="antigravity_proxy",
                model_name=model_name,
                task_type=task_type,
                prompt_summary=redact_secrets(prompt_summary),
                latency_ms=latency_ms,
                http_status=200 if success else 502,
                retry_count=0,
                success=success,
            )

    async def _run_visual_verification(
        self,
        *,
        cid: str,
        ghost_patch: dict[str, Any],
        fast_model: str,
        ws_send: WsSendFn,
    ) -> bool:
        """WebSocket uzerinden snapshot ister ve FAST model ile gorsel dogrulama yapar."""
        snapshot_reply = await ws_send(
            {
                "type": "request_snapshot",
                "patchId": ghost_patch["patchId"],
                "correlationId": cid,
            }
        )
        snapshot_b64: str | None = None
        if isinstance(snapshot_reply, str) and snapshot_reply.strip():
            snapshot_b64 = snapshot_reply.strip()
        elif isinstance(snapshot_reply, dict):
            raw = snapshot_reply.get("snapshotBase64")
            if isinstance(raw, str) and raw.strip():
                snapshot_b64 = raw.strip()

        if not snapshot_b64:
            return False

        verify_ok = True
        verify_notes = "Gorsel dogrulama tamamlandi."
        start = time.perf_counter()
        try:
            verify_resp = await self._proxy_client.chat_completions(
                [
                    {"role": "system", "content": _VERIFY_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "text",
                                "text": f"Yama ozeti: {ghost_patch['summary']}",
                            },
                            {
                                "type": "image_url",
                                "image_url": {"url": to_image_data_uri(snapshot_b64)},
                            },
                        ],
                    },
                ],
                model=fast_model,
            )
            elapsed_ms = (time.perf_counter() - start) * 1000.0
            await self._log_ai_fallback(
                cid=cid,
                model_name=fast_model,
                task_type="visual_verify",
                prompt_summary=ghost_patch["summary"],
                latency_ms=elapsed_ms,
                success=True,
            )
            choices = verify_resp.get("choices") or []
            if choices and isinstance(choices[0], dict):
                raw_txt = str(choices[0].get("message", {}).get("content") or "").strip()
                if raw_txt:
                    try:
                        parsed = json.loads(raw_txt)
                        if isinstance(parsed, dict):
                            verify_ok = bool(parsed.get("ok", True))
                            verify_notes = str(parsed.get("notes") or verify_notes)
                    except ValueError:
                        verify_notes = raw_txt[:300]
        except ProviderError as exc:
            verify_ok = False
            verify_notes = redact_secrets(str(exc))

        await ws_send(
            {
                "type": "verification_result",
                "patchId": ghost_patch["patchId"],
                "ok": verify_ok,
                "notes": verify_notes,
                "modelUsed": fast_model,
                "correlationId": cid,
            }
        )
        return True

    @trace_call()
    async def run_turn(
        self,
        *,
        project_id: str,
        message: str,
        history: list[dict[str, str]] | None = None,
        scene_json: dict[str, Any] | None = None,
        snapshot_base64: str | None = None,
        deep_think: bool = False,
        model_overrides: dict[str, str] | None = None,
        ws_send: WsSendFn | None = None,
    ) -> dict[str, Any]:
        """Tek bir tasarim konusma turunu calistirir ve GhostPatch uretir."""
        cid = get_correlation_id()
        safe_scene = scene_json or {"id": project_id, "layers": []}
        layers = safe_scene.get("layers") if isinstance(safe_scene.get("layers"), list) else []
        layer_count = len(layers)
        gears = self._resolve_gear_models(model_overrides)

        if _is_clear_canvas_request(message):
            canvas_w = int(safe_scene.get("width") or 1920)
            canvas_h = int(safe_scene.get("height") or 1080)
            delete_cmds: list[dict[str, Any]] = [
                {"commandId": "layer.delete", "params": {"layerId": str(lyr["id"])}}
                for lyr in layers
                if isinstance(lyr, dict) and str(lyr.get("id") or "").strip()
            ]
            clear_patch: dict[str, Any] | None = None
            if delete_cmds:
                clear_patch = build_ghost_patch(
                    delete_cmds,
                    summary="Tuvali Temizle",
                    rationale=f"Mevcut {len(delete_cmds)} katman sahneden kaldırılıyor.",
                    canvas_width=canvas_w,
                    canvas_height=canvas_h,
                )
                clear_reply = (
                    f"Tuvaldeki mevcut {len(delete_cmds)} katmanı silmek için "
                    "temizleme yaması hazırlandı."
                )
            else:
                clear_reply = "Tuval zaten boş; silinecek katman bulunamadı."

            executed_verification = False
            if clear_patch is not None and ws_send is not None:
                await ws_send(
                    {
                        "type": "ghost_patch",
                        "patch": clear_patch,
                        "correlationId": cid,
                    }
                )
                executed_verification = await self._run_visual_verification(
                    cid=cid,
                    ghost_patch=clear_patch,
                    fast_model=gears["fast"],
                    ws_send=ws_send,
                )

            if self._log_repo is not None:
                await self._log_repo.write_system_log(
                    correlation_id=cid,
                    event_code="AGENT_CLEAR_CANVAS",
                    message="Clear canvas commands generated",
                    source="agent",
                    extra={"projectId": project_id, "deletedCount": len(delete_cmds)},
                )

            return {
                "reply": clear_reply,
                "ghostPatch": clear_patch,
                "clarificationOptions": [],
                "executedVerification": executed_verification,
                "modelUsed": gears["fast"],
                "correlationId": cid,
            }

        if ws_send is not None:
            await ws_send(
                {
                    "type": "step_progress",
                    "step": "intent_check",
                    "model": gears["light"],
                    "correlationId": cid,
                }
            )

        intent_info = await self._classify_intent(
            message=message,
            layer_count=layer_count,
            light_model=gears["light"],
        )
        mode = str(safe_scene.get("mode") or "free")
        is_discovery = _is_advice_discovery_request(message, intent_info)
        should_gen_image = not is_discovery and _should_generate_image_asset(
            message,
            mode,
            history,
            layer_count=layer_count,
        )
        selected_model = self._select_execution_model(
            gears=gears,
            layer_count=layer_count,
            deep_think=deep_think,
            intent_info=intent_info,
        )

        if ws_send is not None:
            await ws_send(
                {
                    "type": "step_progress",
                    "step": "orchestrating",
                    "model": selected_model,
                    "correlationId": cid,
                }
            )

        user_history_text = _collect_substantive_user_context(history, message)
        full_context_text = user_history_text
        existing_subj = _find_existing_subject_layer(safe_scene)

        # Kullanici mevcut gorseli bozmadan sadece katmanlara ayirmak isterse 0-fark bolme uygula
        if existing_subj is not None and _is_decompose_only_request(message):
            decoded_pair = _decode_layer_rgba_and_ref_png(existing_subj)
            if decoded_pair is not None:
                subj_rgba, _ = decoded_pair
                sub_parts = split_graphic_into_sublayers(
                    subj_rgba,
                    base_name=str(existing_subj.get("name") or "Logo").replace(" Özne", ""),
                )
                if sub_parts:
                    src_h, src_w = subj_rgba.shape[:2]
                    tf = (
                        existing_subj.get("transform")
                        if isinstance(existing_subj.get("transform"), dict)
                        else {}
                    )
                    base_x = float(tf.get("x") or 0)
                    base_y = float(tf.get("y") or 0)
                    ed_data = (
                        existing_subj.get("data")
                        if isinstance(existing_subj.get("data"), dict)
                        else {}
                    )
                    raw_tw = float(ed_data.get("width") or src_w)
                    raw_th = float(ed_data.get("height") or src_h)
                    target_w = raw_tw * abs(float(tf.get("scaleX") or 1))
                    target_h = raw_th * abs(float(tf.get("scaleY") or 1))
                    sx = target_w / max(1.0, float(src_w))
                    sy = target_h / max(1.0, float(src_h))

                    decomp_cmds: list[dict[str, Any]] = []
                    for part in sub_parts:
                        bx, by, bw, bh = part["bbox"]
                        override_rgba = part.get("override_rgba")
                        if (
                            isinstance(override_rgba, np.ndarray)
                            and override_rgba.shape[:2] == subj_rgba.shape[:2]
                        ):
                            crop_rgba = override_rgba[by : by + bh, bx : bx + bw].copy()
                        else:
                            pmask = part["mask"]
                            crop_mask = pmask[by : by + bh, bx : bx + bw]
                            crop_rgba = np.zeros((bh, bw, 4), dtype=np.uint8)
                            crop_rgba[crop_mask] = subj_rgba[by : by + bh, bx : bx + bw][crop_mask]
                        crop_b64 = encode_rgba_to_png_b64(crop_rgba)
                        out_w = max(8, int(round(bw * sx)))
                        out_h = max(8, int(round(bh * sy)))
                        out_x = int(round(base_x + bx * sx))
                        out_y = int(round(base_y + by * sy))
                        decomp_cmds.append(
                            {
                                "commandId": "layer.create",
                                "params": {
                                    "name": str(part["label"]),
                                    "type": "raster",
                                    "semanticRole": str(part.get("semanticRole") or "subject_part"),
                                    "x": out_x,
                                    "y": out_y,
                                    "width": out_w,
                                    "height": out_h,
                                    "data": {
                                        "width": out_w,
                                        "height": out_h,
                                        "imageB64": crop_b64,
                                        "rgbaB64": crop_b64,
                                        "mimeType": "image/png",
                                        "dataUri": f"data:image/png;base64,{crop_b64}",
                                    },
                                },
                            }
                        )
                    if existing_subj.get("id"):
                        decomp_cmds.append(
                            {
                                "commandId": "layer.update",
                                "params": {"layerId": str(existing_subj["id"]), "visible": False},
                            }
                        )
                    decomp_patch = build_ghost_patch(
                        decomp_cmds,
                        summary="Mevcut Logoyu Parça & Renk Katmanlarına Ayır",
                        rationale=(
                            f"Orijinal logo pikselleri korunarak {len(sub_parts)} düzenlenebilir "
                            "alt katmana ayrıldı (orijinal katman yedekte gizlendi)."
                        ),
                        canvas_width=int(safe_scene.get("width") or 1920),
                        canvas_height=int(safe_scene.get("height") or 1080),
                    )
                    executed_verification = False
                    if ws_send is not None:
                        await ws_send(
                            {"type": "ghost_patch", "patch": decomp_patch, "correlationId": cid}
                        )
                        executed_verification = await self._run_visual_verification(
                            cid=cid,
                            ghost_patch=decomp_patch,
                            fast_model=gears["fast"],
                            ws_send=ws_send,
                        )
                    return {
                        "reply": (
                            f"Mevcut logonuz pikselleri hiç bozulmadan {len(sub_parts)} ayrı "
                            "seçilebilir katmana ayrıldı; orijinal katman yedek olarak gizlendi."
                        ),
                        "ghostPatch": decomp_patch,
                        "clarificationOptions": [],
                        "executedVerification": executed_verification,
                        "modelUsed": gears["fast"],
                        "correlationId": cid,
                    }

        if should_gen_image:
            canvas_w = int(safe_scene.get("width") or 1920)
            canvas_h = int(safe_scene.get("height") or 1080)
            spec = await self._synthesize_design_spec(
                history=history,
                message=message,
                full_context_text=full_context_text,
                safe_scene=safe_scene,
                model=selected_model,
            )
            accent_hex = spec["accentHex"]
            bg_hex = spec["bgHex"]
            if _wants_brown_in_logo_separate_from_bg(full_context_text):
                bg_hex = "#121318"
            brand_title = spec["brandTitle"] if spec.get("includeBrandText", True) else ""
            rare_font = spec["fontFamily"]
            subject_brief = str(spec["imagePromptEn"] or full_context_text)[:2200]
            neg_prompt = str(spec.get("negativePromptEn") or "").strip()

            if spec.get("allowMonogramLetters") and spec.get("monogramLetters"):
                mono = spec["monogramLetters"]
                letter_rule = (
                    f"Integrate subtle geometric '{mono}' monogram form into the emblem "
                    "silhouette ONLY; STRICTLY NO FULL WORDS, NO BRAND NAME TEXT, NO SLOGANS."
                )
            else:
                letter_rule = "STRICTLY NO TEXT, NO LETTERS, NO WORDS."

            style_rule = (
                "Flat minimalist geometric vector logo symbol ONLY, crisp solid/two-tone "
                "silhouette, clean minimal shapes, negative space craftsmanship, NOT a cartoon "
                "illustration, NO detailed scene."
                if spec.get("isMinimalVector")
                else (
                    "Crisp vector-style emblem silhouette, clean edges, "
                    "high contrast, studio quality."
                )
            )
            frame_rule = (
                f"Isolated central emblem with {spec.get('outerFrameShape', 'geometric')} border "
                "integrated cleanly"
                if spec.get("wantOuterFrame")
                else "Isolated central mark ONLY, NO OUTER BORDER FRAME, NO BACKGROUND BADGE"
            )
            neg_clause = f" Strictly AVOID: {neg_prompt}." if neg_prompt else ""

            # Kahverengi/koyu logo detaylarinin kesimde silinmemesi icin gecici kesim zemini #E5E7EB
            cutout_backdrop = "#18181B" if bg_hex == "#F8FAFC" else "#E5E7EB"
            if _wants_brown_in_logo_separate_from_bg(full_context_text) or any(
                k in full_context_text.lower() for k in ("kahverengi", "kahve rengi")
            ):
                cutout_backdrop = "#E5E7EB"

            wants_reset = any(
                k in message.lower() for k in ("sıfırdan", "sifirdan", "bambaşka", "tamamen yeni")
            )
            is_surgical_revision = existing_subj is not None and not wants_reset
            ref_images: list[tuple[bytes, str]] | None = None
            if is_surgical_revision and existing_subj is not None:
                decoded_ref = _decode_layer_rgba_and_ref_png(existing_subj)
                if decoded_ref is not None:
                    _, ref_png = decoded_ref
                    ref_images = [(ref_png, "image/png")]
                else:
                    is_surgical_revision = False

            if is_surgical_revision and ref_images:
                img_prompt = (
                    "STRICT SURGICAL EDIT OF THE PROVIDED REFERENCE LOGO IMAGE: "
                    "Keep the exact same composition, pose, silhouette, geometric facets, "
                    "proportions, and emblem layout nearly IDENTICAL to the reference image. "
                    "Do NOT redesign from scratch or alter anything that was not requested. "
                    f"Keep solid {cutout_backdrop} background untouched for crisp cutout. "
                    f"ONLY apply this requested modification (plus brown/gold balance on the logo "
                    f"itself, NOT as the background): {message[:900]}. "
                    f"{letter_rule} No watermark."
                )
            else:
                img_prompt = (
                    f"{frame_rule}, {letter_rule} "
                    f"Centered on flat solid {cutout_backdrop} light backdrop (NOT dark brown) "
                    "with zero text labels. "
                    f"Primary accent color {accent_hex}.{neg_clause} "
                    f"Design specification: {subject_brief}. "
                    f"{style_rule} No watermark."
                )
            try:
                img_res = await self._proxy_client.generate_image(
                    img_prompt,
                    input_images=ref_images,
                )
                img_b64 = base64.b64encode(img_res.image_bytes).decode("ascii")
                data_uri = f"data:{img_res.mime_type};base64,{img_b64}"
                size = max(240, min(canvas_w, canvas_h) - 240)
                img_x = max(0, (canvas_w - size) // 2)
                img_y = max(20, (canvas_h - size) // 2 - (44 if brand_title else 0))

                subject_rgba = cutout_solid_backdrop_and_refine(
                    img_res.image_bytes, crop_to_alpha=True
                )

                existing_bg = _find_existing_layer_by_role(safe_scene, role="background")
                existing_text = _find_existing_layer_by_role(
                    safe_scene, role="text", layer_type="text"
                )
                img_commands: list[dict[str, Any]] = []
                if is_surgical_revision and existing_bg and existing_bg.get("id"):
                    img_commands.append(
                        {
                            "commandId": "layer.update",
                            "params": {
                                "layerId": str(existing_bg["id"]),
                                "data": {
                                    "shapeKind": "rect",
                                    "shape": "rect",
                                    "width": canvas_w,
                                    "height": canvas_h,
                                    "fillHex": bg_hex,
                                },
                            },
                        }
                    )
                else:
                    img_commands.append(
                        {
                            "commandId": "layer.create",
                            "params": {
                                "name": "Zemin Arka Plan",
                                "type": "shape",
                                "semanticRole": "background",
                                "x": 0,
                                "y": 0,
                                "width": canvas_w,
                                "height": canvas_h,
                                "data": {
                                    "shapeKind": "rect",
                                    "shape": "rect",
                                    "width": canvas_w,
                                    "height": canvas_h,
                                    "fillHex": bg_hex,
                                },
                            },
                        }
                    )

                if subject_rgba is not None:
                    if spec.get("wantOuterFrame"):
                        frame_kind = (
                            "hexagon" if spec.get("outerFrameShape") == "hexagon" else "circle"
                        )
                        frame_fill = _derive_harmonized_frame_fill(bg_hex)
                        img_commands.append(
                            {
                                "commandId": "layer.create",
                                "params": {
                                    "name": "Dış Çerçeve",
                                    "type": "shape",
                                    "semanticRole": "outer_frame",
                                    "x": img_x,
                                    "y": img_y,
                                    "width": size,
                                    "height": size,
                                    "data": {
                                        "shapeKind": frame_kind,
                                        "shape": frame_kind,
                                        "width": size,
                                        "height": size,
                                        "fillHex": frame_fill,
                                        "strokeHex": accent_hex,
                                        "strokeWidth": 6,
                                    },
                                },
                            }
                        )

                    src_h, src_w = subject_rgba.shape[:2]
                    ratio = 0.78 if spec.get("wantOuterFrame") else 0.92
                    max_sub_dim = max(64, int(round(size * ratio)))
                    scale = min(max_sub_dim / max(1, src_w), max_sub_dim / max(1, src_h))
                    sub_w = max(16, int(round(src_w * scale)))
                    sub_h = max(16, int(round(src_h * scale)))
                    sub_x = max(0, (canvas_w - sub_w) // 2)
                    sub_y = max(0, img_y + (size - sub_h) // 2)

                    sub_parts = split_graphic_into_sublayers(
                        subject_rgba,
                        base_name=brand_title or "Logo",
                    )
                    if len(sub_parts) > 1:
                        for part in sub_parts:
                            bx, by, bw, bh = part["bbox"]
                            override_rgba = part.get("override_rgba")
                            if (
                                isinstance(override_rgba, np.ndarray)
                                and override_rgba.shape[:2] == subject_rgba.shape[:2]
                            ):
                                crop_rgba = override_rgba[by : by + bh, bx : bx + bw].copy()
                            else:
                                pmask = part["mask"]
                                crop_mask = pmask[by : by + bh, bx : bx + bw]
                                crop_rgba = np.zeros((bh, bw, 4), dtype=np.uint8)
                                crop_rgba[crop_mask] = subject_rgba[by : by + bh, bx : bx + bw][
                                    crop_mask
                                ]
                            crop_b64 = encode_rgba_to_png_b64(crop_rgba)
                            out_w = max(8, int(round(bw * scale)))
                            out_h = max(8, int(round(bh * scale)))
                            out_x = int(round(sub_x + bx * scale))
                            out_y = int(round(sub_y + by * scale))
                            img_commands.append(
                                {
                                    "commandId": "layer.create",
                                    "params": {
                                        "name": str(part["label"]),
                                        "type": "raster",
                                        "semanticRole": str(part.get("semanticRole") or "subject"),
                                        "x": out_x,
                                        "y": out_y,
                                        "width": out_w,
                                        "height": out_h,
                                        "data": {
                                            "width": out_w,
                                            "height": out_h,
                                            "imageB64": crop_b64,
                                            "mimeType": "image/png",
                                            "dataUri": f"data:image/png;base64,{crop_b64}",
                                        },
                                    },
                                }
                            )
                    else:
                        clean_b64 = encode_rgba_to_png_b64(subject_rgba)
                        img_commands.append(
                            {
                                "commandId": "layer.create",
                                "params": {
                                    "name": f"{brand_title or 'AI'} Özne",
                                    "type": "raster",
                                    "semanticRole": "subject",
                                    "x": sub_x,
                                    "y": sub_y,
                                    "width": sub_w,
                                    "height": sub_h,
                                    "data": {
                                        "width": sub_w,
                                        "height": sub_h,
                                        "imageB64": clean_b64,
                                        "mimeType": "image/png",
                                        "dataUri": f"data:image/png;base64,{clean_b64}",
                                    },
                                },
                            }
                        )

                    if is_surgical_revision and existing_subj and existing_subj.get("id"):
                        img_commands.append(
                            {
                                "commandId": "layer.update",
                                "params": {
                                    "layerId": str(existing_subj["id"]),
                                    "visible": False,
                                },
                            }
                        )

                    if brand_title and not (is_surgical_revision and existing_text is not None):
                        display_title = _turkish_upper(brand_title)
                        text_layer_id = f"text-brand-{cid[:8]}"
                        bounds_w = min(canvas_w - 120, max(560, len(display_title) * 46))
                        text_x = max(40, (canvas_w - bounds_w) // 2)
                        img_commands.append(
                            {
                                "commandId": "text.create",
                                "params": {
                                    "layerId": text_layer_id,
                                    "name": brand_title or display_title,
                                    "text": display_title,
                                    "x": text_x,
                                    "y": min(canvas_h - 60, img_y + size + 28),
                                    "boundsWidth": bounds_w,
                                    "align": "center",
                                    "fontSize": 56,
                                    "fontFamily": rare_font,
                                    "fontWeight": "700",
                                    "color": accent_hex,
                                    "colorHex": accent_hex,
                                },
                            }
                        )
                        if spec.get("wantTextWarp"):
                            img_commands.append(
                                {
                                    "commandId": "text.warp_edge",
                                    "params": {
                                        "layerId": text_layer_id,
                                        "warpMode": "arc",
                                        "strength": 18,
                                    },
                                }
                            )
                else:
                    # Decode edilemeyen test/sahte PNG baytlari icin geriye donuk uyumlu fallback
                    img_commands.append(
                        {
                            "commandId": "layer.create",
                            "params": {
                                "name": f"{brand_title or 'AI'} Logo Görseli",
                                "type": "raster",
                                "semanticRole": "subject",
                                "x": img_x,
                                "y": img_y,
                                "width": size,
                                "height": size,
                                "data": {
                                    "width": size,
                                    "height": size,
                                    "imageB64": img_b64,
                                    "mimeType": img_res.mime_type,
                                    "dataUri": data_uri,
                                },
                            },
                        }
                    )
                    if brand_title:
                        display_title = _turkish_upper(brand_title)
                        bounds_w = min(canvas_w - 120, max(560, len(display_title) * 46))
                        text_x = max(40, (canvas_w - bounds_w) // 2)
                        img_commands.append(
                            {
                                "commandId": "text.create",
                                "params": {
                                    "name": brand_title,
                                    "text": display_title,
                                    "x": text_x,
                                    "y": min(canvas_h - 40, img_y + size + 36),
                                    "boundsWidth": bounds_w,
                                    "align": "center",
                                    "fontSize": 56,
                                    "fontFamily": rare_font,
                                    "fontWeight": "700",
                                    "color": accent_hex,
                                    "colorHex": accent_hex,
                                },
                            }
                        )

                part_count = max(1, len(img_commands) - 1)
                ghost_patch = build_ghost_patch(
                    img_commands,
                    summary=f"{brand_title or 'Özel'} Hibrit AI Taslağı",
                    rationale=(
                        f"{img_res.model_name} ile izole özne üretildi ve düzenlenebilir "
                        f"katmanlarla ({accent_hex} vurgu, '{rare_font}' tipografi) birleştirildi."
                    ),
                    canvas_width=canvas_w,
                    canvas_height=canvas_h,
                )

                executed_verification = False
                if ws_send is not None:
                    await ws_send(
                        {
                            "type": "ghost_patch",
                            "patch": ghost_patch,
                            "correlationId": cid,
                        }
                    )
                    executed_verification = await self._run_visual_verification(
                        cid=cid,
                        ghost_patch=ghost_patch,
                        fast_model=gears["fast"],
                        ws_send=ws_send,
                    )

                return {
                    "reply": (
                        f"İsteğiniz doğrultusunda izole özne ({img_res.model_name}) ve "
                        f"düzenlenebilir katmanlar ({accent_hex} vurgu, '{rare_font}' yazı tipi, "
                        f"{part_count} katman/efekt) hibrit olarak sahneye eklendi."
                    ),
                    "ghostPatch": ghost_patch,
                    "clarificationOptions": [],
                    "executedVerification": executed_verification,
                    "modelUsed": img_res.model_name,
                    "correlationId": cid,
                }
            except ProviderError:
                # Gorsel uretim modeli mevcut degilse standart arac orkestrasyonuna dus
                pass

        scene_summary = json.dumps(
            {
                "projectId": project_id,
                "mode": safe_scene.get("mode", "free"),
                "width": safe_scene.get("width", 1920),
                "height": safe_scene.get("height", 1080),
                "layerCount": layer_count,
                "layers": [
                    {
                        "id": lyr.get("id"),
                        "name": lyr.get("name"),
                        "type": lyr.get("type"),
                        "semanticRole": lyr.get("semanticRole"),
                    }
                    for lyr in layers[:30]
                    if isinstance(lyr, dict)
                ],
            },
            ensure_ascii=False,
        )
        user_text = f"Sahne Ozeti:\n{scene_summary}\n\nKullanici Istegi:\n{message}"
        user_content: str | list[dict[str, Any]]
        if snapshot_base64 and snapshot_base64.strip():
            user_content = [
                {"type": "text", "text": user_text},
                {
                    "type": "image_url",
                    "image_url": {"url": to_image_data_uri(snapshot_base64)},
                },
            ]
        else:
            user_content = user_text

        start = time.perf_counter()
        system_prompt = _DISCOVER_SYSTEM_PROMPT if is_discovery else _DIRECTOR_SYSTEM_PROMPT
        chat_messages: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
        if isinstance(history, list):
            for item in history[-24:]:
                if not isinstance(item, dict):
                    continue
                role = item.get("role")
                content = str(item.get("content") or "").strip()
                if role in ("user", "assistant") and content:
                    chat_messages.append({"role": role, "content": content[:2000]})
        chat_messages.append({"role": "user", "content": user_content})

        completion = await self._proxy_client.chat_completions(
            chat_messages,
            tools=None if is_discovery else to_openai_tools(),
            model=selected_model,
        )
        elapsed_ms = (time.perf_counter() - start) * 1000.0
        await self._log_ai_fallback(
            cid=cid,
            model_name=selected_model,
            task_type="orchestrator_discover" if is_discovery else "orchestrator_turn",
            prompt_summary=message,
            latency_ms=elapsed_ms,
            success=True,
        )

        reply, commands, summary, rationale = parse_completion_response(completion)
        ghost_patch: dict[str, Any] | None = None
        clarification_options: list[dict[str, str]] = []
        if is_discovery:
            commands = []
            clarification_options = _build_clarification_options(message)
        elif commands:
            canvas_w = int(safe_scene.get("width") or 1920)
            canvas_h = int(safe_scene.get("height") or 1080)
            ghost_patch = build_ghost_patch(
                commands,
                summary=summary,
                rationale=rationale,
                canvas_width=canvas_w,
                canvas_height=canvas_h,
            )

        if not reply:
            reply = (
                f"{summary} ({len(commands)} katman/düzenleme önizlemeye hazırlandı)"
                if ghost_patch
                else "Tasarım önerisi hazırlandı."
            )

        executed_verification = False
        if ghost_patch is not None and ws_send is not None:
            await ws_send(
                {
                    "type": "ghost_patch",
                    "patch": ghost_patch,
                    "correlationId": cid,
                }
            )
            executed_verification = await self._run_visual_verification(
                cid=cid,
                ghost_patch=ghost_patch,
                fast_model=gears["fast"],
                ws_send=ws_send,
            )

        if self._log_repo is not None:
            await self._log_repo.write_system_log(
                correlation_id=cid,
                event_code="AGENT_TURN_COMPLETED",
                message=redact_secrets(f"Orchestrator turn completed using {selected_model}"),
                source="agent",
                extra={
                    "projectId": project_id,
                    "modelUsed": selected_model,
                    "layerCount": layer_count,
                    "hasGhostPatch": ghost_patch is not None,
                    "executedVerification": executed_verification,
                },
            )

        return {
            "reply": redact_secrets(reply),
            "ghostPatch": ghost_patch,
            "clarificationOptions": clarification_options,
            "executedVerification": executed_verification,
            "modelUsed": selected_model,
            "correlationId": cid,
        }
