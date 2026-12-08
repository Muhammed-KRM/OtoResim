"""LLM/VLM ve Görsel Üretim sağlayıcıları için soyut arayüzler (SOLID DIP)."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any


@dataclass(slots=True)
class ImageGenerationResult:
    """Görsel üretim veya düzenleme yanıtı."""

    image_bytes: bytes
    mime_type: str
    provider_name: str
    model_name: str


class LLMProvider(ABC):
    """Metin, VLM ve Tool-Calling sözleşmesi."""

    @abstractmethod
    async def check_health(self) -> bool:
        """Sağlayıcı erişilebilirliğini denetler."""

    @abstractmethod
    async def chat_completions(
        self,
        messages: list[dict[str, Any]],
        *,
        tools: list[dict[str, Any]] | None = None,
        model: str | None = None,
    ) -> dict[str, Any]:
        """OpenAI uyumlu sohbet / tool çağrısı yapar."""


class ImageProvider(ABC):
    """Görsel üretim, ışıklandırma ve lokal inpaint sözleşmesi."""

    @abstractmethod
    async def generate_image(
        self,
        prompt: str,
        *,
        input_images: list[tuple[bytes, str]] | None = None,
        model: str | None = None,
    ) -> ImageGenerationResult:
        """Prompt ve opsiyonel referans görsellerle görsel üretir."""
