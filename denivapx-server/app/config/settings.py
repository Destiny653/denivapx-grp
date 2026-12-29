from functools import lru_cache
import os
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Denivapx Server"
    api_prefix: str = "/v1"
    denivapx_base_url: str | None = None
    database_url: str = "sqlite:///./denivapx.db"
    neon_auth_base_url: str | None = None
    platform_admin_email: str = "fokundem653@gmail.com"
    frontend_origins: str = "http://localhost:3000"
    storage_root: Path = Field(default=Path("./storage"), validate_default=True)
    max_upload_bytes: int = 10 * 1024 * 1024
    max_bulk_upload_files: int = 20
    allowed_extensions: str = "jpg,jpeg,png,gif,webp,avif"
    r2_account_id: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket_name: str | None = None
    r2_endpoint_url: str | None = None
    r2_public_base_url: str | None = None
    dvx_cdn_base_url: str | None = None
    dvx_edge_telemetry_secret: str | None = None
    cache_control_immutable: str = "public, max-age=31536000, immutable"
    cache_control_revalidate: str = "public, max-age=3600, s-maxage=86400"

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @field_validator("storage_root")
    @classmethod
    def use_writable_vercel_directory(cls, value: Path) -> Path:
        if os.getenv("VERCEL") == "1" and not value.is_absolute():
            return Path("/tmp/denivapx-storage") / value
        return value

    @property
    def r2_configured(self) -> bool:
        return all(
            value and value.strip()
            for value in (
                self.r2_account_id,
                self.r2_access_key_id,
                self.r2_secret_access_key,
                self.r2_bucket_name,
                self.r2_endpoint_url,
            )
        )

    @property
    def effective_cdn_base_url(self) -> str | None:
        raw = self.dvx_cdn_base_url or self.r2_public_base_url
        return raw.strip().rstrip("/") if raw and raw.strip() else None

    @property
    def allowed_extension_set(self) -> set[str]:
        return {item.strip().lower().lstrip(".") for item in self.allowed_extensions.split(",") if item.strip()}

    def cache_control_for(self, cache_mode: str = "immutable") -> str:
        if cache_mode == "revalidate":
            return self.cache_control_revalidate
        return self.cache_control_immutable


@lru_cache
def get_settings() -> Settings:
    return Settings()
