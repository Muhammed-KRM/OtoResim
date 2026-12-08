"""Güvenlik yardımcıları: sır maskeleme, log temizleme, Path Traversal engeli ve MIME doğrulama."""

import hashlib
import re
from pathlib import Path
from typing import Any

from api.core.exceptions import StorageSecurityError, ValidationError

ALLOWED_IMAGE_MIMES: frozenset[str] = frozenset(
    {
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/svg+xml",
    }
)

_SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"sk-[A-Za-z0-9_\-]{8,}"), "sk-***REDACTED***"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._\-]{8,}", re.IGNORECASE), r"\1***REDACTED***"),
    (re.compile(r"(key=)[^&\s\"']+", re.IGNORECASE), r"\1***REDACTED***"),
)

_SENSITIVE_KEY_WORDS: tuple[str, ...] = (
    "api_key",
    "apikey",
    "secret",
    "token",
    "password",
    "authorization",
    "proxy_key",
)

_BASE64_HINT_RE = re.compile(r"^[A-Za-z0-9+/=\r\n]{160,}$")


def redact_secrets(text: str) -> str:
    """Metin içindeki API anahtarlarını ve Bearer token'larını maskeler."""
    cleaned = text
    for pattern, repl in _SECRET_PATTERNS:
        cleaned = pattern.sub(repl, cleaned)
    return cleaned


def summarize_large_values(value: Any, *, max_str_len: int = 300) -> Any:
    """Büyük base64/byte verilerini log şişmesini önlemek için boyut + SHA-256 özete dönüştürür."""
    if isinstance(value, (bytes, bytearray)):
        digest = hashlib.sha256(value).hexdigest()[:16]
        return f"<bytes len={len(value)} sha256={digest}>"
    if isinstance(value, str):
        stripped = value.strip()
        if stripped.startswith("data:image/") or _BASE64_HINT_RE.match(stripped):
            raw = stripped.encode("utf-8", errors="ignore")
            digest = hashlib.sha256(raw).hexdigest()[:16]
            return f"<base64_or_datauri len={len(stripped)} sha256={digest} head={stripped[:24]}>"
        redacted = redact_secrets(value)
        if len(redacted) > max_str_len:
            return f"{redacted[:max_str_len]}...<truncated len={len(redacted)}>"
        return redacted
    if isinstance(value, dict):
        return sanitize_payload_for_log(value)
    if isinstance(value, (list, tuple)):
        items = [summarize_large_values(v, max_str_len=max_str_len) for v in value[:25]]
        if len(value) > 25:
            items.append(f"...<{len(value) - 25} more>")
        return items
    return value


def sanitize_payload_for_log(payload: dict[str, Any]) -> dict[str, Any]:
    """Sözlük içindeki hassas anahtarları maskeler ve büyük değerleri özetler."""
    sanitized: dict[str, Any] = {}
    for k, v in payload.items():
        lowered = str(k).lower()
        if any(word in lowered for word in _SENSITIVE_KEY_WORDS):
            sanitized[k] = "***REDACTED***"
        else:
            sanitized[k] = summarize_large_values(v)
    return sanitized


def validate_safe_path(base_dir: Path, relative_path: str) -> Path:
    """Göreceli dosya yolunun temel dizin dışına çıkmasını (Path Traversal) engeller."""
    if not relative_path or relative_path.startswith(("/", "\\")) or ":" in relative_path:
        raise StorageSecurityError(f"Gecersiz veya mutlak dosya yolu reddedildi: {relative_path}")
    base_resolved = base_dir.resolve()
    target = (base_resolved / relative_path).resolve()
    try:
        target.relative_to(base_resolved)
    except ValueError as exc:
        raise StorageSecurityError(f"Dizin disina cikis engellendi: {relative_path}") from exc
    return target


def validate_image_mime(mime_type: str) -> str:
    """Yalnızca izin verilen görsel MIME türlerini kabul eder."""
    normalized = mime_type.strip().lower()
    if normalized not in ALLOWED_IMAGE_MIMES:
        raise ValidationError(
            f"Desteklenmeyen gorsel turu: {mime_type}",
            recovery_action="Yalnizca PNG, JPEG, WebP veya SVG yukleyin.",
        )
    return normalized
