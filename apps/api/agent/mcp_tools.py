"""OtoResim editor komut semalari, MCP/OpenAI tool donusumu ve GhostPatch kurucusu (T13)."""

import json
import re
from typing import Any
from uuid import uuid4

from api.core.observability import get_correlation_id

_HEX_COLOR_PATTERN = r"^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$"
_HEX_COLOR_RE = re.compile(_HEX_COLOR_PATTERN)

_BLEND_MODE_ENUM: list[str] = [
    "normal",
    "dissolve",
    "darken",
    "multiply",
    "color_burn",
    "linear_burn",
    "darker_color",
    "lighten",
    "screen",
    "color_dodge",
    "linear_dodge",
    "lighter_color",
    "overlay",
    "soft_light",
    "hard_light",
    "vivid_light",
    "linear_light",
    "pin_light",
    "hard_mix",
    "difference",
    "exclusion",
    "subtract",
    "divide",
    "hue",
    "saturation",
    "color",
    "luminosity",
]

_LAYER_TYPE_ENUM: list[str] = [
    "raster",
    "vector",
    "text",
    "shape",
    "sketch_guide",
    "adjustment",
    "mask",
]

EDITOR_COMMAND_SPECS: dict[str, dict[str, Any]] = {
    "layer.create": {
        "id": "layer.create",
        "label": "Katman Olustur",
        "category": "layer",
        "description": "Sahneye yeni bir raster, vektor, metin, sekil veya ayar katmani ekler.",
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "layerId": {"type": "string", "minLength": 1},
                "name": {"type": "string", "minLength": 1},
                "type": {"type": "string", "enum": _LAYER_TYPE_ENUM},
                "semanticRole": {"type": "string"},
                "x": {"type": "number"},
                "y": {"type": "number"},
                "width": {"type": "number", "minimum": 1},
                "height": {"type": "number", "minimum": 1},
                "opacity": {"type": "number", "minimum": 0.0, "maximum": 1.0},
                "blendMode": {"type": "string", "enum": _BLEND_MODE_ENUM},
                "fillHex": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "fillColor": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "strokeHex": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "shapeKind": {"type": "string"},
                "data": {"type": "object"},
            },
            "required": ["name", "type"],
            "additionalProperties": False,
        },
    },
    "layer.update": {
        "id": "layer.update",
        "label": "Katmani Guncelle",
        "category": "layer",
        "description": (
            "Mevcut katmanin gorunurluk, opaklik, karisim modu veya donusumunu gunceller."
        ),
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "layerId": {"type": "string", "minLength": 1},
                "name": {"type": "string", "minLength": 1},
                "semanticRole": {"type": "string"},
                "visible": {"type": "boolean"},
                "locked": {"type": "boolean"},
                "opacity": {"type": "number", "minimum": 0.0, "maximum": 1.0},
                "blendMode": {"type": "string", "enum": _BLEND_MODE_ENUM},
                "transform": {"type": "object"},
                "data": {"type": "object"},
            },
            "required": ["layerId"],
            "additionalProperties": False,
        },
    },
    "layer.delete": {
        "id": "layer.delete",
        "label": "Katman Sil",
        "category": "layer",
        "description": "Belirtilen katmani sahneden kaldirir.",
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "layerId": {"type": "string", "minLength": 1},
            },
            "required": ["layerId"],
            "additionalProperties": False,
        },
    },
    "layer.reorder": {
        "id": "layer.reorder",
        "label": "Katman Sirala",
        "category": "layer",
        "description": "Katmanin z-duzeni indeksini yeni hedef konuma tasir.",
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "layerId": {"type": "string", "minLength": 1},
                "targetIndex": {"type": "integer", "minimum": 0},
            },
            "required": ["layerId", "targetIndex"],
            "additionalProperties": False,
        },
    },
    "layer.set_style": {
        "id": "layer.set_style",
        "label": "Katman Stili Ayarla",
        "category": "layer",
        "description": (
            "Katmana kontur (stroke), golge (dropShadow), dis isima veya bulaniklik ekler."
        ),
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "layerId": {"type": "string", "minLength": 1},
                "stroke": {"type": "object"},
                "dropShadow": {"type": "object"},
                "outerGlow": {"type": "object"},
                "blurPx": {"type": "number", "minimum": 0.0},
            },
            "required": ["layerId"],
            "additionalProperties": False,
        },
    },
    "path.create_bezier": {
        "id": "path.create_bezier",
        "label": "Bezier Yolu Olustur",
        "category": "vector",
        "description": (
            "Kontrol noktalarindan yeni bir duzenlenebilir vektor Bezier yolu olusturur."
        ),
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "minLength": 1},
                "points": {
                    "type": "array",
                    "minItems": 2,
                    "items": {
                        "type": "object",
                        "properties": {
                            "x": {"type": "number"},
                            "y": {"type": "number"},
                            "inX": {"type": "number"},
                            "inY": {"type": "number"},
                            "outX": {"type": "number"},
                            "outY": {"type": "number"},
                        },
                        "required": ["x", "y"],
                    },
                },
                "closed": {"type": "boolean"},
                "strokeColor": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "fillColor": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "strokeWidth": {"type": "number", "minimum": 0.0},
            },
            "required": ["name", "points"],
            "additionalProperties": False,
        },
    },
    "path.bend_segment": {
        "id": "path.bend_segment",
        "label": "Yol Segmenti Buk",
        "category": "vector",
        "description": (
            "Vektor katmandaki secili Bezier segmentinin egrilik tutamaclarini kaydirir."
        ),
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "layerId": {"type": "string", "minLength": 1},
                "segmentIndex": {"type": "integer", "minimum": 0},
                "dx": {"type": "number"},
                "dy": {"type": "number"},
            },
            "required": ["layerId", "segmentIndex", "dx", "dy"],
            "additionalProperties": False,
        },
    },
    "path.boolean_op": {
        "id": "path.boolean_op",
        "label": "Vektor Boolean Islemi",
        "category": "vector",
        "description": "Iki vektor katman arasinda birlestirme, cikarma, kesisim veya XOR uygular.",
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "operation": {
                    "type": "string",
                    "enum": ["union", "subtract", "intersect", "xor"],
                },
                "targetLayerId": {"type": "string", "minLength": 1},
                "operandLayerId": {"type": "string", "minLength": 1},
            },
            "required": ["operation", "targetLayerId", "operandLayerId"],
            "additionalProperties": False,
        },
    },
    "text.create": {
        "id": "text.create",
        "label": "Metin Katmani Olustur",
        "category": "text",
        "description": "Belirtilen konum ve tipografi ayarlariyla yeni metin katmani ekler.",
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "layerId": {"type": "string", "minLength": 1},
                "text": {"type": "string", "minLength": 1},
                "x": {"type": "number"},
                "y": {"type": "number"},
                "name": {"type": "string", "minLength": 1},
                "fontFamily": {"type": "string", "minLength": 1},
                "fontSize": {"type": "number", "minimum": 1},
                "fontWeight": {"type": "string"},
                "color": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "colorHex": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "align": {"type": "string", "enum": ["left", "center", "right"]},
                "boundsWidth": {"type": "number", "minimum": 1},
            },
            "required": ["text", "x", "y"],
            "additionalProperties": False,
        },
    },
    "text.warp_edge": {
        "id": "text.warp_edge",
        "label": "Metin Kenar Bukme",
        "category": "text",
        "description": "Metin katmanina yay, dalga veya perspektif kenar bukme efekti uygular.",
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "layerId": {"type": "string", "minLength": 1},
                "warpMode": {
                    "type": "string",
                    "enum": ["arc", "wave", "bulge", "flag", "perspective"],
                },
                "strength": {"type": "number", "minimum": -100.0, "maximum": 100.0},
            },
            "required": ["layerId", "warpMode", "strength"],
            "additionalProperties": False,
        },
    },
    "color.apply_60_30_10": {
        "id": "color.apply_60_30_10",
        "label": "60-30-10 Renk Uyumla",
        "category": "color",
        "description": "Sahneye 60% ana, 30% ikincil ve 10% vurgu renk teorisi paletini uygular.",
        "requiresAi": False,
        "parameters": {
            "type": "object",
            "properties": {
                "primaryHex": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "secondaryHex": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "accentHex": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "targetLayerIds": {
                    "type": "array",
                    "items": {"type": "string", "minLength": 1},
                },
            },
            "required": ["primaryHex", "secondaryHex", "accentHex"],
            "additionalProperties": False,
        },
    },
    "relight.live_apply": {
        "id": "relight.live_apply",
        "label": "Canli Isiklandirma",
        "category": "relight",
        "description": "Hedef katmana yonlu isik (azimut, yukseklik, renk ve siddet) uygular.",
        "requiresAi": True,
        "parameters": {
            "type": "object",
            "properties": {
                "targetLayerId": {"type": "string", "minLength": 1},
                "azimuthDeg": {"type": "number", "minimum": -360.0, "maximum": 360.0},
                "elevationDeg": {"type": "number", "minimum": -90.0, "maximum": 90.0},
                "colorHex": {"type": "string", "pattern": _HEX_COLOR_PATTERN},
                "intensity": {"type": "number", "minimum": 0.0, "maximum": 5.0},
            },
            "required": ["targetLayerId", "azimuthDeg", "elevationDeg", "colorHex"],
            "additionalProperties": False,
        },
    },
    "canvas.crop_inpaint": {
        "id": "canvas.crop_inpaint",
        "label": "Bolgesel AI Inpaint",
        "category": "ai_vision",
        "description": "Belirtilen dikdortgen bolgeyi kirpip Nano Banana 2 ile yeniden uretir.",
        "requiresAi": True,
        "parameters": {
            "type": "object",
            "properties": {
                "x": {"type": "number", "minimum": 0},
                "y": {"type": "number", "minimum": 0},
                "width": {"type": "number", "minimum": 1},
                "height": {"type": "number", "minimum": 1},
                "prompt": {"type": "string", "minLength": 1},
                "targetLayerId": {"type": "string", "minLength": 1},
            },
            "required": ["x", "y", "width", "height", "prompt"],
            "additionalProperties": False,
        },
    },
}


def resolve_tool_name(name: str) -> str:
    """OpenAI veya MCP tool adini kanonik CommandId degerine esler."""
    if name in EDITOR_COMMAND_SPECS:
        return name
    candidate = name.replace("_", ".", 1)
    if candidate in EDITOR_COMMAND_SPECS:
        return candidate
    for cmd_id in EDITOR_COMMAND_SPECS:
        if cmd_id.replace(".", "_") == name:
            return cmd_id
    return name


def to_openai_tools() -> list[dict[str, Any]]:
    """Tum 13 editor komutunu OpenAI/MCP tool JSON Schema listesine donusturur."""
    tools: list[dict[str, Any]] = []
    for spec in EDITOR_COMMAND_SPECS.values():
        tools.append(
            {
                "type": "function",
                "function": {
                    "name": spec["id"],
                    "description": spec["description"],
                    "parameters": spec["parameters"],
                },
            }
        )
    return tools


def _validate_value(key: str, value: Any, schema: dict[str, Any]) -> str | None:
    expected_type = schema.get("type")
    if expected_type == "string":
        if not isinstance(value, str):
            return f"'{key}' string olmalidir."
        min_len = schema.get("minLength")
        if min_len is not None and len(value.strip()) < min_len:
            return f"'{key}' bos birakilamaz."
        pattern = schema.get("pattern")
        if pattern == _HEX_COLOR_PATTERN and not _HEX_COLOR_RE.match(value):
            return f"'{key}' gecerli bir hex renk (#RRGGBB) olmalidir."
        enum_vals = schema.get("enum")
        if enum_vals is not None and value not in enum_vals:
            return f"'{key}' izin verilen degerlerden biri olmalidir: {enum_vals}"
    elif expected_type == "integer":
        if isinstance(value, bool) or not isinstance(value, int):
            return f"'{key}' integer olmalidir."
        if "minimum" in schema and value < schema["minimum"]:
            return f"'{key}' en az {schema['minimum']} olmalidir."
        if "maximum" in schema and value > schema["maximum"]:
            return f"'{key}' en fazla {schema['maximum']} olmalidir."
    elif expected_type == "number":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return f"'{key}' sayi olmalidir."
        if "minimum" in schema and value < schema["minimum"]:
            return f"'{key}' en az {schema['minimum']} olmalidir."
        if "maximum" in schema and value > schema["maximum"]:
            return f"'{key}' en fazla {schema['maximum']} olmalidir."
    elif expected_type == "boolean":
        if not isinstance(value, bool):
            return f"'{key}' boolean olmalidir."
    elif expected_type == "object":
        if not isinstance(value, dict):
            return f"'{key}' object/dict olmalidir."
        nested_props = schema.get("properties", {})
        for req in schema.get("required", []):
            if req not in value or value[req] is None:
                return f"'{key}.{req}' zorunludur."
        for sub_k, sub_v in value.items():
            if sub_k in nested_props:
                err = _validate_value(f"{key}.{sub_k}", sub_v, nested_props[sub_k])
                if err:
                    return err
    elif expected_type == "array":
        if not isinstance(value, list):
            return f"'{key}' array/list olmalidir."
        min_items = schema.get("minItems")
        if min_items is not None and len(value) < min_items:
            return f"'{key}' en az {min_items} oge icermelidir."
        item_schema = schema.get("items")
        if isinstance(item_schema, dict):
            for idx, item in enumerate(value):
                err = _validate_value(f"{key}[{idx}]", item, item_schema)
                if err:
                    return err
    return None


def validate_tool_call(command_id: str, params: dict[str, Any]) -> tuple[bool, str | None]:
    """Komut kimligi ile parametreleri JSON Schema kurallarina gore dogrular."""
    if not isinstance(command_id, str) or command_id not in EDITOR_COMMAND_SPECS:
        return False, f"Gecersiz komut kimligi: {command_id}"
    if not isinstance(params, dict):
        return False, "Parametreler bir sozluk (dict) olmalidir."

    schema = EDITOR_COMMAND_SPECS[command_id]["parameters"]
    properties: dict[str, Any] = schema.get("properties", {})
    required: list[str] = schema.get("required", [])

    for req_key in required:
        if req_key not in params or params[req_key] is None:
            return False, f"Zorunlu parametre eksik: {req_key}"

    if schema.get("additionalProperties") is False:
        unknown_keys = [k for k in params if k not in properties]
        if unknown_keys:
            return False, f"Tanimsiz parametre(ler): {', '.join(unknown_keys)}"

    for key, val in params.items():
        if val is None and key not in required:
            continue
        prop_schema = properties.get(key)
        if prop_schema is None:
            continue
        err = _validate_value(key, val, prop_schema)
        if err:
            return False, err

    return True, None


def _is_background_layer_command(
    cmd: dict[str, Any],
    canvas_width: int,
    canvas_height: int,
) -> bool:
    """Arka plan veya tuvalin >=%85'ini kaplayan dolgu katmanlarini tespit eder."""
    command_id = str(cmd.get("commandId") or "")
    if command_id != "layer.create":
        return False
    params = cmd.get("params")
    if not isinstance(params, dict):
        return False

    role = str(params.get("semanticRole") or "").strip().lower()
    if role in ("background", "backdrop"):
        return True

    name = str(params.get("name") or "").strip().lower()
    if any(token in name for token in ("background", "backdrop", "arka plan", "arkaplan", "zemin")):
        return True

    data = params.get("data") if isinstance(params.get("data"), dict) else {}
    width = float(params.get("width") or data.get("width") or 0)
    height = float(params.get("height") or data.get("height") or 0)
    canvas_area = max(1, canvas_width * canvas_height)
    return width > 0 and height > 0 and (width * height) >= (0.85 * canvas_area)


def _enforce_background_z_order(
    commands: list[dict[str, Any]],
    canvas_width: int,
    canvas_height: int,
) -> list[dict[str, Any]]:
    """Arka plan katman komutlarini listenin basina alir (en alta yerlesmesini saglar)."""
    bg_cmds: list[dict[str, Any]] = []
    fg_cmds: list[dict[str, Any]] = []
    for cmd in commands:
        if _is_background_layer_command(cmd, canvas_width, canvas_height):
            bg_cmds.append(cmd)
        else:
            fg_cmds.append(cmd)
    return [*bg_cmds, *fg_cmds]


def build_ghost_patch(
    commands: list[dict[str, Any]],
    summary: str,
    rationale: str,
    patch_id: str | None = None,
    canvas_width: int = 1920,
    canvas_height: int = 1080,
) -> dict[str, Any]:
    """Dogrulanmis komut listesinden GhostPatch sozlugu uretir."""
    if not isinstance(commands, list):
        raise ValueError("commands bir liste olmalidir.")

    cid = get_correlation_id()
    normalized_commands: list[dict[str, Any]] = []
    for raw_cmd in commands:
        if not isinstance(raw_cmd, dict):
            raise ValueError("Her komut bir sozluk olmalidir.")
        command_id = str(raw_cmd.get("commandId") or raw_cmd.get("command_id") or "")
        params = raw_cmd.get("params")
        if params is None or not isinstance(params, dict):
            raise ValueError(f"Komut parametreleri gecersiz: {command_id}")

        ok, err = validate_tool_call(command_id, params)
        if not ok:
            raise ValueError(err or f"Komut dogrulanamadi: {command_id}")

        actor = raw_cmd.get("actor", "ai_agent")
        if actor not in ("user", "ai_agent"):
            actor = "ai_agent"

        normalized_commands.append(
            {
                "commandId": command_id,
                "params": dict(params),
                "actor": actor,
                "correlationId": raw_cmd.get("correlationId") or cid,
            }
        )

    ordered_commands = _enforce_background_z_order(
        normalized_commands,
        canvas_width=max(1, int(canvas_width)),
        canvas_height=max(1, int(canvas_height)),
    )

    return {
        "patchId": patch_id or str(uuid4()),
        "summary": summary.strip() or "AI tasarim yamasi",
        "rationale": rationale.strip() or "Sahne duzeni ve gorsel denge iyilestirmesi.",
        "commands": ordered_commands,
        "status": "pending",
    }


_FENCED_JSON_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)\s*```", re.IGNORECASE)


def to_image_data_uri(b64_or_uri: str, mime_type: str = "image/png") -> str:
    """Ham base64 dizesini gerekiyorsa data URI formatina cevirir."""
    cleaned = b64_or_uri.strip()
    if cleaned.startswith("data:image/"):
        return cleaned
    return f"data:{mime_type};base64,{cleaned}"


def _extract_json_candidates(text: str) -> list[Any]:
    """Metin icindeki JSON bloklarini (ham veya fenced) ayiklar."""
    candidates: list[Any] = []
    stripped = text.strip()
    if not stripped:
        return candidates

    for match in _FENCED_JSON_RE.finditer(stripped):
        block = match.group(1).strip()
        try:
            candidates.append(json.loads(block))
        except ValueError:
            continue

    if not candidates and (stripped.startswith("{") or stripped.startswith("[")):
        try:
            candidates.append(json.loads(stripped))
        except ValueError:
            pass
    return candidates


def _collect_valid_commands(raw_items: list[Any]) -> list[dict[str, Any]]:
    valid: list[dict[str, Any]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        raw_id = str(item.get("commandId") or item.get("command_id") or "")
        cmd_id = resolve_tool_name(raw_id)
        params = item.get("params") if isinstance(item.get("params"), dict) else {}
        ok, _err = validate_tool_call(cmd_id, params)
        if ok:
            valid.append({"commandId": cmd_id, "params": params, "actor": "ai_agent"})
    return valid


def parse_completion_response(
    completion: dict[str, Any],
    *,
    default_summary: str = "AI tasarim yamasi",
    default_rationale: str = "Sahne duzeni ve gorsel denge iyilestirmesi.",
) -> tuple[str, list[dict[str, Any]], str, str]:
    """OpenAI chat completion yanitindan (reply, valid_commands, summary, rationale) ayiklar.

    Proxy duz metin veya gecersiz JSON donerse hata firlatmadan zarif geri dusus yapar.
    """
    choices = completion.get("choices")
    if not isinstance(choices, list) or not choices:
        return "", [], default_summary, default_rationale

    first = choices[0] if isinstance(choices[0], dict) else {}
    message = first.get("message") if isinstance(first.get("message"), dict) else {}
    raw_content = message.get("content")
    if isinstance(raw_content, list):
        text_parts = [
            str(part.get("text", ""))
            for part in raw_content
            if isinstance(part, dict) and part.get("type") == "text"
        ]
        content = "\n".join(p for p in text_parts if p).strip()
    else:
        content = str(raw_content or "").strip()

    commands: list[dict[str, Any]] = []
    summary = default_summary
    rationale = default_rationale
    reply = content

    tool_calls = message.get("tool_calls")
    if isinstance(tool_calls, list):
        for tc in tool_calls:
            if not isinstance(tc, dict):
                continue
            fn = tc.get("function")
            if not isinstance(fn, dict):
                continue
            cmd_id = resolve_tool_name(str(fn.get("name") or ""))
            raw_args = fn.get("arguments", {})
            if isinstance(raw_args, str):
                try:
                    params = json.loads(raw_args) if raw_args.strip() else {}
                except ValueError:
                    continue
            elif isinstance(raw_args, dict):
                params = raw_args
            else:
                continue
            ok, _err = validate_tool_call(cmd_id, params)
            if ok:
                commands.append({"commandId": cmd_id, "params": params, "actor": "ai_agent"})

    for parsed in _extract_json_candidates(content):
        if isinstance(parsed, dict):
            if isinstance(parsed.get("summary"), str) and parsed["summary"].strip():
                summary = parsed["summary"].strip()
            if isinstance(parsed.get("rationale"), str) and parsed["rationale"].strip():
                rationale = parsed["rationale"].strip()
            for reply_key in ("reply", "answer", "message"):
                if isinstance(parsed.get(reply_key), str) and parsed[reply_key].strip():
                    reply = parsed[reply_key].strip()
                    break
            if isinstance(parsed.get("commands"), list):
                commands.extend(_collect_valid_commands(parsed["commands"]))
            elif "commandId" in parsed or "command_id" in parsed:
                commands.extend(_collect_valid_commands([parsed]))
        elif isinstance(parsed, list):
            commands.extend(_collect_valid_commands(parsed))

    if commands and not reply:
        reply = summary

    return reply, commands, summary, rationale
