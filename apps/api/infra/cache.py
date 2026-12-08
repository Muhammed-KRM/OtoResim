"""Soyut önbellek arayüzü ve süreç içi LRU/TTL adaptörü (ileride tek .env ile Redis)."""

from abc import ABC, abstractmethod
from typing import Any

from cachetools import TTLCache


class CacheProvider(ABC):
    """Önbellek sözleşmesi (InMemoryLRU <-> Redis)."""

    @abstractmethod
    async def get(self, key: str) -> Any | None:
        """Anahtar değerini döndürür."""

    @abstractmethod
    async def set(self, key: str, value: Any, *, ttl_sec: int = 300) -> None:
        """Değeri TTL ile yazar."""

    @abstractmethod
    async def delete(self, key: str) -> None:
        """Anahtarı siler."""


class InMemoryLRUCache(CacheProvider):
    """Başlangıç için 0 MB dış servis gerektiren bellek içi TTL önbellek."""

    def __init__(self, maxsize: int = 512, default_ttl: int = 300) -> None:
        self._cache: TTLCache[str, Any] = TTLCache(maxsize=maxsize, ttl=default_ttl)

    async def get(self, key: str) -> Any | None:
        return self._cache.get(key)

    async def set(self, key: str, value: Any, *, ttl_sec: int = 300) -> None:  # noqa: ARG002
        self._cache[key] = value

    async def delete(self, key: str) -> None:
        self._cache.pop(key, None)
