"""3 vitesli Tasarim Yonetmeni Orkestratoru (T14)."""

import base64
import json
import re
import time
from collections.abc import Awaitable, Callable
from typing import Any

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

WsSendFn = Callable[[dict[str, Any]], Awaitable[Any]]

_DIRECTOR_SYSTEM_PROMPT = (
    "Sen OtoResim'in AI Tasarim Yonetmenisin. Kullanicinin tasarim istegini ve mevcut sahne "
    "JSON'ini analiz ederek 13 editor aracindan (tool_calls) uygun olanlari uret. "
    "60-30-10 renk dengesi, gorsel hiyerarsi ve katman temizligini gozet. "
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


def _should_generate_image_asset(
    message: str,
    mode: str,
    history: list[dict[str, str]] | None,
) -> bool:
    lowered = message.strip().lower()
    has_draw_action = any(k in lowered for k in _DRAW_ACTION_KEYWORDS)
    if not has_draw_action:
        return False
    combined = lowered
    if isinstance(history, list):
        recent = " ".join(str(h.get("content") or "").lower() for h in history[-4:])
        combined = f"{recent} {lowered}"
    if mode in ("logo", "character"):
        return True
    return any(k in combined for k in _IMAGE_GEN_KEYWORDS)


def _pick_rare_font_for_context(context_text: str) -> str:
    lowered = context_text.lower()
    if any(
        k in lowered
        for k in ("resmi", "kurumsal", "klasik", "saray", "kulup", "kulüb", "oyun")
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


def _extract_brand_title_from_text(text: str) -> str:
    m = re.search(
        r"(?:bu|marka(?:\s+adı)?(?:\s*[:=])?)\s+"
        r"([A-Za-zÇĞİÖŞÜçğıöşü0-9]+(?:\s+[A-Za-zÇĞİÖŞÜçğıöşü0-9]+){0,2})\s+"
        r"(?:adında|isimli|kulübü)",
        text,
        re.IGNORECASE,
    )
    if m and m.group(1).strip():
        return m.group(1).strip()
    return ""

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
        should_gen_image = (
            not is_discovery
            and _should_generate_image_asset(message, mode, history)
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

        history_text = " ".join(
            str(h.get("content") or "")
            for h in (history or [])[-8:]
            if isinstance(h, dict)
        )
        full_context_text = f"{history_text}\n{message}".strip()

        if should_gen_image:
            canvas_w = int(safe_scene.get("width") or 1920)
            canvas_h = int(safe_scene.get("height") or 1080)
            accent_hex = _extract_primary_hex_from_text(full_context_text, "#E8B204")
            brand_title = _extract_brand_title_from_text(full_context_text)
            rare_font = _pick_rare_font_for_context(full_context_text)
            bg_hex = "#0F172A"
            if any(k in full_context_text.lower() for k in ("kahve", "kahverengi")):
                bg_hex = "#231710"
            elif any(k in full_context_text.lower() for k in ("açık", "acik", "krem", "beyaz")):
                bg_hex = "#F8FAFC"

            img_prompt = (
                "Professional minimalist vector emblem mascot logo artwork, centered on a solid "
                f"{bg_hex} background. Primary accent color {accent_hex}. "
                f"Design brief: {full_context_text[:900]}. "
                "Crisp geometric shapes, clean silhouettes, high contrast, studio quality, "
                "bespoke typography style, no blurry text, no watermark."
            )
            try:
                img_res = await self._proxy_client.generate_image(img_prompt)
                img_b64 = base64.b64encode(img_res.image_bytes).decode("ascii")
                data_uri = f"data:{img_res.mime_type};base64,{img_b64}"
                size = min(canvas_w, canvas_h) - 180
                img_x = max(0, (canvas_w - size) // 2)
                img_y = max(20, (canvas_h - size) // 2 - (40 if brand_title else 0))

                img_commands: list[dict[str, Any]] = [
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
                            "data": {"width": canvas_w, "height": canvas_h, "fillHex": bg_hex},
                        },
                    },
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
                    },
                ]
                if brand_title:
                    img_commands.append(
                        {
                            "commandId": "text.create",
                            "params": {
                                "name": brand_title,
                                "text": brand_title.upper(),
                                "x": max(80, canvas_w // 2 - 260),
                                "y": min(canvas_h - 60, img_y + size + 58),
                                "fontSize": 56,
                                "fontFamily": rare_font,
                                "fontWeight": "700",
                                "colorHex": accent_hex,
                            },
                        }
                    )

                ghost_patch = build_ghost_patch(
                    img_commands,
                    summary=f"{brand_title or 'Özel'} AI Logo Taslağı",
                    rationale=(
                        f"{img_res.model_name} ile üretildi; tipografi için nadir "
                        f"'{rare_font}' fontu ve {accent_hex} vurgu rengi uygulandı."
                    ),
                    canvas_width=canvas_w,
                    canvas_height=canvas_h,
                )
                return {
                    "reply": (
                        f"İsteğiniz doğrultusunda ({accent_hex} ana renk, {bg_hex} zemin ve "
                        f"nadir '{rare_font}' yazı tipiyle) görsel tasarım oluşturuldu. "
                        "Tuvalde inceleyip 'Onayla ve Uygula' veya 'Vazgeç' diyebilirsiniz."
                    ),
                    "ghostPatch": ghost_patch,
                    "clarificationOptions": [],
                    "executedVerification": False,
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
            for item in history[-10:]:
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
