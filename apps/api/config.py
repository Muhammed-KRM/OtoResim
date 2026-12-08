"""OtoResim uygulama yapılandırması (.env tabanlı, mutlak yol içermez)."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Pydantic BaseSettings ile ortam değişkeni yönetimi."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    log_level: str = "INFO"

    database_url: str = "postgresql+asyncpg://otoresim:otoresim_dev_pass@127.0.0.1:5439/otoresim"

    storage_driver: str = "local"
    cache_driver: str = "memory"
    queue_driver: str = "memory"
    data_dir: str = "./data"

    antigravity_proxy_url: str = "http://127.0.0.1:8045/v1"
    antigravity_proxy_key: str = "CHANGE_ME"
    antigravity_fast_model: str = "gemini-3.8-flash-tiered"
    antigravity_light_model: str = "gemini-3.5-flash-lite"
    antigravity_smart_model: str = "gemini-4-neon-medium"
    antigravity_expert_model: str = "gemini-4-hydrogen-tiered-high"
    antigravity_search_model: str = "gemini-4-hydrogen-sonar"
    antigravity_image_model: str = "gemini-3.1-flash-image"

    @property
    def model_roles(self) -> dict[str, str]:
        """Uygulama içi 3 vitesli görev rollerine göre aktif Proxy modellerini döndürür."""
        return {
            "fast": self.antigravity_fast_model,
            "light": self.antigravity_light_model,
            "smart": self.antigravity_smart_model,
            "expert": self.antigravity_expert_model,
            "search": self.antigravity_search_model,
            "image": self.antigravity_image_model,
        }

    enable_optional_cloud_providers: bool = False
    api_host: str = "127.0.0.1"
    api_port: int = 8010
    cors_origins: str = "http://127.0.0.1:5175,http://localhost:5175"

    max_upload_bytes: int = Field(default=25 * 1024 * 1024)
    proxy_max_concurrency: int = Field(default=2, ge=1, le=8)
    proxy_timeout_sec: float = Field(default=45.0, ge=5.0, le=300.0)

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def resolved_data_dir(self) -> Path:
        return Path(self.data_dir).resolve()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Önbellekli yapılandırma nesnesi döndürür."""
    return Settings()
