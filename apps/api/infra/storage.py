"""Soyut dosya depolama arayüzü ve güvenli yerel disk adaptörü."""

import hashlib
from abc import ABC, abstractmethod
from pathlib import Path

from api.config import get_settings
from api.core.security import validate_safe_path


class AssetStorage(ABC):
    """Medya dosyaları için depolama sözleşmesi (LocalDisk <-> S3/MinIO)."""

    @abstractmethod
    async def save_bytes(self, relative_key: str, data: bytes) -> tuple[str, str, int]:
        """Veriyi kaydeder ve (storage_key, sha256, size_bytes) döndürür."""

    @abstractmethod
    async def read_bytes(self, relative_key: str) -> bytes:
        """Kayıtlı dosyayı bayt olarak okur."""

    @abstractmethod
    async def exists(self, relative_key: str) -> bool:
        """Dosyanın varlığını doğrular."""


class LocalDiskStorage(AssetStorage):
    """Path Traversal korumalı yerel disk depolama adaptörü."""

    def __init__(self, base_dir: Path | None = None) -> None:
        self._base_dir = (base_dir or get_settings().resolved_data_dir / "assets").resolve()
        self._base_dir.mkdir(parents=True, exist_ok=True)

    async def save_bytes(self, relative_key: str, data: bytes) -> tuple[str, str, int]:
        target = validate_safe_path(self._base_dir, relative_key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        digest = hashlib.sha256(data).hexdigest()
        return relative_key, digest, len(data)

    async def read_bytes(self, relative_key: str) -> bytes:
        target = validate_safe_path(self._base_dir, relative_key)
        return target.read_bytes()

    async def exists(self, relative_key: str) -> bool:
        target = validate_safe_path(self._base_dir, relative_key)
        return target.is_file()
