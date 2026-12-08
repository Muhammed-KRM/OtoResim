"""Yerel Antigravity Proxy API istemcisi (/v1 OpenAI + /v1beta Nano Banana 2)."""

import asyncio
import base64
import time
from typing import Any

import httpx
from api.config import get_settings
from api.core.exceptions import ProviderError
from api.core.observability import get_correlation_id
from api.core.security import redact_secrets
from api.db.log_repository import LogRepository
from api.providers.base import ImageGenerationResult, ImageProvider, LLMProvider


class AntigravityProxyClient(LLMProvider, ImageProvider):
    """Semafor kontrollü, retry ve AIRequestLog kayıtlı yerel Proxy adaptörü."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        log_repo: LogRepository | None = None,
        max_concurrency: int | None = None,
        timeout_sec: float | None = None,
    ) -> None:
        settings = get_settings()
        self._v1_url = (base_url or settings.antigravity_proxy_url).rstrip("/")
        if not self._v1_url.endswith("/v1"):
            self._root_url = self._v1_url
            self._v1_url = f"{self._v1_url}/v1"
        else:
            self._root_url = self._v1_url[:-3]

        self._api_key = api_key or settings.antigravity_proxy_key
        self._vlm_model = settings.antigravity_fast_model
        self._image_model = settings.antigravity_image_model
        self._timeout = timeout_sec or settings.proxy_timeout_sec
        self._semaphore = asyncio.Semaphore(max_concurrency or settings.proxy_max_concurrency)
        self._transport = transport
        self._log_repo = log_repo

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=self._timeout, transport=self._transport)

    async def check_health(self) -> bool:
        try:
            async with self._build_client() as client:
                resp = await client.get(
                    f"{self._v1_url}/models",
                    headers={"Authorization": f"Bearer {self._api_key}"},
                )
                return resp.status_code < 500
        except httpx.HTTPError:
            return False

    async def list_models(self) -> list[str]:
        """Proxy `/v1/models` uç noktasından erişilebilir model ID listesini döndürür."""
        try:
            async with self._build_client() as client:
                resp = await client.get(
                    f"{self._v1_url}/models",
                    headers={"Authorization": f"Bearer {self._api_key}"},
                )
                if resp.status_code >= 400:
                    return []
                data = resp.json().get("data", [])
                return [
                    str(item["id"]) for item in data if isinstance(item, dict) and item.get("id")
                ]
        except (httpx.HTTPError, ValueError):
            return []

    async def chat_completions(
        self,
        messages: list[dict[str, Any]],
        *,
        tools: list[dict[str, Any]] | None = None,
        model: str | None = None,
    ) -> dict[str, Any]:
        target_model = model or self._vlm_model
        payload: dict[str, Any] = {"model": target_model, "messages": messages}
        if tools:
            payload["tools"] = tools

        return await self._post_with_retry(
            url=f"{self._v1_url}/chat/completions",
            headers={
                "Authorization": f"Bearer {self._api_key}",
                "Content-Type": "application/json",
            },
            json_body=payload,
            task_type="vlm_chat",
            model_name=target_model,
            prompt_summary=str(messages[-1].get("content", ""))[:200] if messages else "",
        )

    async def generate_image(
        self,
        prompt: str,
        *,
        input_images: list[tuple[bytes, str]] | None = None,
        model: str | None = None,
    ) -> ImageGenerationResult:
        target_model = model or self._image_model
        parts: list[dict[str, Any]] = []
        for img_bytes, mime in input_images or []:
            parts.append(
                {
                    "inlineData": {
                        "mimeType": mime,
                        "data": base64.b64encode(img_bytes).decode("ascii"),
                    }
                }
            )
        parts.append({"text": prompt})

        endpoint = f"{self._root_url}/v1beta/models/{target_model}:generateContent"
        data = await self._post_with_retry(
            url=endpoint,
            params={"key": self._api_key},
            headers={"Content-Type": "application/json"},
            json_body={
                "contents": [{"role": "user", "parts": parts}],
                "generationConfig": {"responseModalities": ["TEXT", "IMAGE"]},
            },
            task_type="image_generate",
            model_name=target_model,
            prompt_summary=prompt[:200],
        )

        cand_parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
        for part in cand_parts:
            inline = part.get("inlineData")
            if inline and inline.get("data"):
                return ImageGenerationResult(
                    image_bytes=base64.b64decode(inline["data"]),
                    mime_type=inline.get("mimeType", "image/png"),
                    provider_name="antigravity_proxy",
                    model_name=target_model,
                )
        raise ProviderError("Proxy yaniti gorsel icermiyor.")

    async def _post_with_retry(
        self,
        *,
        url: str,
        headers: dict[str, str],
        json_body: dict[str, Any],
        task_type: str,
        model_name: str,
        prompt_summary: str,
        params: dict[str, str] | None = None,
        max_retries: int = 2,
    ) -> dict[str, Any]:
        cid = get_correlation_id()
        last_status = 0
        start = time.perf_counter()

        async with self._semaphore:
            for attempt in range(max_retries + 1):
                try:
                    async with self._build_client() as client:
                        resp = await client.post(
                            url, params=params, headers=headers, json=json_body
                        )
                        last_status = resp.status_code
                        if resp.status_code < 400:
                            elapsed = (time.perf_counter() - start) * 1000.0
                            if self._log_repo:
                                await self._log_repo.write_ai_request(
                                    correlation_id=cid,
                                    provider="antigravity_proxy",
                                    model_name=model_name,
                                    task_type=task_type,
                                    prompt_summary=prompt_summary,
                                    latency_ms=elapsed,
                                    http_status=last_status,
                                    retry_count=attempt,
                                    success=True,
                                )
                            return resp.json()
                        if resp.status_code < 500 and resp.status_code != 429:
                            break
                except httpx.HTTPError:
                    last_status = 0

                if attempt < max_retries:
                    await asyncio.sleep(0.25 * (2**attempt))

        elapsed = (time.perf_counter() - start) * 1000.0
        if self._log_repo:
            await self._log_repo.write_ai_request(
                correlation_id=cid,
                provider="antigravity_proxy",
                model_name=model_name,
                task_type=task_type,
                prompt_summary=prompt_summary,
                latency_ms=elapsed,
                http_status=last_status,
                retry_count=max_retries,
                success=False,
            )
        raise ProviderError(
            redact_secrets(f"Proxy istegi basarisiz oldu (http={last_status})."),
            status_code=502,
        )
