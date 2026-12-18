"""Application settings and loopback safety validation."""

from __future__ import annotations

from pathlib import Path
from urllib.parse import urlparse

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def is_loopback_url(url: str) -> bool:
    """Return True if URL uses http/https and resolves strictly to a loopback host."""
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    if parsed.scheme not in {"http", "https"}:
        return False
    hostname = (parsed.hostname or "").lower()
    return hostname in LOOPBACK_HOSTS


class Settings(BaseSettings):
    """Runtime settings loaded from environment variables or backend/.env."""

    model_config = SettingsConfigDict(
        env_file=("backend/.env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    faultline_host: str = Field(default="127.0.0.1")
    faultline_port: int = Field(default=8000, ge=1, le=65535)
    faultline_db_path: Path = Field(default=Path("backend/data/faultline.db"))
    faultline_artifacts_dir: Path = Field(default=Path("artifacts/runs"))

    sandbox_host: str = Field(default="127.0.0.1")
    sandbox_port: int = Field(default=8001, ge=1, le=65535)
    sandbox_base_url: str = Field(default="http://127.0.0.1:8001")
    sandbox_db_path: Path = Field(default=Path("sandbox/data/sandbox.db"))

    playwright_headless: bool = Field(default=True)
    playwright_timeout_ms: int = Field(default=15000, ge=1000, le=120000)

    gemini_api_key: str = Field(default="")
    gemini_model: str = Field(default="gemini-2.5-flash")
    agent_max_iterations: int = Field(default=6, ge=1, le=20)
    agent_max_duration_seconds: int = Field(default=120, ge=10, le=600)

    forge_app_id: str = Field(default="")
    forge_auth_required: bool = Field(default=False)
    forge_jwks_url: str = Field(
        default="https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json"
    )
    forge_rate_limit_rpm: int = Field(default=120, ge=5, le=2000)
    forge_max_runs_per_install_hour: int = Field(default=40, ge=1, le=500)
    mount_embedded_sandbox: bool = Field(default=False)

    @field_validator("sandbox_base_url")
    @classmethod
    def validate_loopback_sandbox(cls, v: str) -> str:
        cleaned = v.rstrip("/")
        if not is_loopback_url(cleaned):
            raise ValueError(
                f"SANDBOX_BASE_URL must target a loopback host (127.0.0.1/localhost/::1), got: {v}"
            )
        return cleaned

    @property
    def ai_enabled(self) -> bool:
        """True only when a non-empty Gemini API key is configured."""
        return bool(self.gemini_api_key and self.gemini_api_key.strip())


def get_settings() -> Settings:
    """Instantiate current Settings from environment."""
    return Settings()
