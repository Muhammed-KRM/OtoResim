"""Crop-and-Zoom cok modlu gorsel QA ve yama onerisi servisi (T15)."""

import json
import time
from typing import Any

from api.agent.mcp_tools import (
    build_ghost_patch,
    parse_completion_response,
    to_image_data_uri,
    to_openai_tools,
)
from api.config import get_settings
from api.core.observability import get_correlation_id, trace_call
from api.core.security import redact_secrets
from api.db.log_repository import LogRepository
from api.providers.antigravity_proxy import AntigravityProxyClient

_VISUAL_QA_SYSTEM_PROMPT = (
    "Sen OtoResim gorsel kalite denetmeni (Visual QA) ajanisin. "
    "Sana tum tuvalin global goruntusu ile kullanicinin isaretledigi yakinlastirilmis (crop) "
    "bolge goruntusu ve bu bolgedeki katman metaverileri verilir. "
    "Soruyu net yanitla; duzeltme gerekiyorsa uygun editor komutlarini (tool_calls) oner."
)


class VisualQAService:
    """Global tuval + kirpilmis bolge uzerinden gorsel denetim ve GhostPatch onerisi uretir."""

    def __init__(
        self,
        proxy_client: AntigravityProxyClient | None = None,
        log_repo: LogRepository | None = None,
    ) -> None:
        self._log_repo = log_repo or LogRepository()
        self._proxy_client = proxy_client or AntigravityProxyClient(log_repo=self._log_repo)

    @trace_call()
    async def analyze_region(
        self,
        project_id: str,
        question: str,
        global_png_b64: str,
        crop_png_b64: str,
        region_layers: list[dict[str, Any]] | dict[str, Any] | None = None,
        deep_think: bool = False,
    ) -> dict[str, Any]:
        """Secili bolgeyi global baglamla VLM'e gonderip yanit ve opsiyonel yama dondurur."""
        cid = get_correlation_id()
        settings = get_settings()
        target_model = (
            settings.antigravity_expert_model if deep_think else settings.antigravity_smart_model
        )

        layers_text = json.dumps(
            region_layers if region_layers is not None else [], ensure_ascii=False
        )
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": _VISUAL_QA_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": (
                            f"Proje: {project_id}\n"
                            f"Bolge Katmanlari: {layers_text}\n"
                            f"Soru: {question}"
                        ),
                    },
                    {
                        "type": "image_url",
                        "image_url": {"url": to_image_data_uri(global_png_b64)},
                    },
                    {
                        "type": "image_url",
                        "image_url": {"url": to_image_data_uri(crop_png_b64)},
                    },
                ],
            },
        ]

        start = time.perf_counter()
        completion = await self._proxy_client.chat_completions(
            messages,
            tools=to_openai_tools(),
            model=target_model,
        )
        elapsed_ms = (time.perf_counter() - start) * 1000.0

        if getattr(self._proxy_client, "_log_repo", None) is None and self._log_repo is not None:
            await self._log_repo.write_ai_request(
                correlation_id=cid,
                provider="antigravity_proxy",
                model_name=target_model,
                task_type="visual_qa",
                prompt_summary=redact_secrets(question),
                latency_ms=elapsed_ms,
                http_status=200,
                retry_count=0,
                success=True,
            )

        answer, commands, summary, rationale = parse_completion_response(
            completion,
            default_summary="Gorsel QA duzeltme onerisi",
            default_rationale="Bolgesel gorsel inceleme sonucu onerilen duzenleme.",
        )

        suggested_patch: dict[str, Any] | None = None
        if commands:
            suggested_patch = build_ghost_patch(commands, summary=summary, rationale=rationale)

        if self._log_repo is not None:
            await self._log_repo.write_system_log(
                correlation_id=cid,
                event_code="VISUAL_QA_COMPLETED",
                message=redact_secrets(
                    f"VisualQA analyzed project {project_id} with {target_model}"
                ),
                source="visual_qa",
                extra={
                    "projectId": project_id,
                    "modelUsed": target_model,
                    "deepThink": deep_think,
                    "hasSuggestedPatch": suggested_patch is not None,
                },
            )

        response: dict[str, Any] = {
            "answer": redact_secrets(answer or "Bolgesel gorsel analiz tamamlandi."),
            "modelUsed": target_model,
            "correlationId": cid,
        }
        if suggested_patch is not None:
            response["suggestedPatch"] = suggested_patch
        return response
