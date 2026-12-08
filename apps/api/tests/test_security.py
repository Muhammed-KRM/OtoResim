"""Güvenlik yardımcıları testleri: sır maskeleme, base64 özetleme, traversal ve MIME."""

from pathlib import Path

import pytest
from api.core.exceptions import StorageSecurityError, ValidationError
from api.core.security import (
    redact_secrets,
    sanitize_payload_for_log,
    summarize_large_values,
    validate_image_mime,
    validate_safe_path,
)


def test_redact_secrets_masks_keys_and_bearer() -> None:
    raw = "key=sk-secret1234567890 Authorization: Bearer abcdef1234567890"
    cleaned = redact_secrets(raw)
    assert "sk-secret1234567890" not in cleaned
    assert "abcdef1234567890" not in cleaned
    assert "***REDACTED***" in cleaned


def test_sanitize_payload_masks_sensitive_keys_and_base64() -> None:
    huge_b64 = "data:image/png;base64," + ("A" * 400)
    sanitized = sanitize_payload_for_log(
        {
            "proxy_key": "sk-1234567890abcdef",
            "image": huge_b64,
            "layerName": "Kilic",
        }
    )
    assert sanitized["proxy_key"] == "***REDACTED***"
    assert sanitized["layerName"] == "Kilic"
    assert str(sanitized["image"]).startswith("<base64_or_datauri len=")
    assert len(str(sanitized["image"])) < 120

    raw_bytes_summary = summarize_large_values(b"\x89PNG\r\n\x1a\n" + b"\x00" * 50)
    assert "<bytes len=58 sha256=" in str(raw_bytes_summary)


def test_validate_safe_path_blocks_traversal_and_absolute(tmp_path: Path) -> None:
    ok_path = validate_safe_path(tmp_path, "proj1/layer.png")
    assert ok_path == (tmp_path / "proj1" / "layer.png").resolve()

    with pytest.raises(StorageSecurityError):
        validate_safe_path(tmp_path, "../escape.png")
    with pytest.raises(StorageSecurityError):
        validate_safe_path(tmp_path, "/etc/passwd")
    with pytest.raises(StorageSecurityError):
        validate_safe_path(tmp_path, "C:/Windows/win.ini")


def test_validate_image_mime() -> None:
    assert validate_image_mime("IMAGE/PNG") == "image/png"
    with pytest.raises(ValidationError):
        validate_image_mime("application/x-msdownload")
