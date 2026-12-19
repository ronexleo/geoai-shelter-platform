"""Application settings, loaded from environment variables / backend/.env.

Secrets (DATABASE_URL, JWT_SECRET, GEMINI_API_KEY ...) are never logged; see `Settings.safe_summary`.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore")

    environment: str = Field("development", pattern="^(development|test|staging|production)$")
    app_name: str = "GeoAI Shelter Intelligence"
    log_level: str = "INFO"

    # --- Database -------------------------------------------------------------------------
    database_url: SecretStr = SecretStr("")
    db_schema: str = "geoai"
    db_ssl: str = Field("require", pattern="^(disable|require|verify-full)$")
    db_ssl_root_cert: str | None = None
    db_pool_min: int = 1
    db_pool_max: int = 8

    # --- Auth -----------------------------------------------------------------------------
    jwt_secret: SecretStr = SecretStr("")
    jwt_ttl_minutes: int = 240
    firebase_project_id: str | None = None          # enables Firebase ID-token login when set
    allow_local_signup: bool = True                 # public self-signup creates role=public only

    # --- CORS / HTTP ------------------------------------------------------------------------
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    rate_limit_per_minute: int = 120
    ai_rate_limit_per_minute: int = 12
    http_user_agent: str = "GeoAI-Shelter-Platform/1.0 (+https://github.com/; disaster shelter research prototype)"

    # --- Gemini ---------------------------------------------------------------------------
    gemini_api_key: SecretStr = SecretStr("")
    gemini_model: str = "gemini-4-hydrogen"
    gemini_timeout_seconds: float = 10.0

    # --- Routing --------------------------------------------------------------------------
    osrm_driving_url: str = "https://router.project-osrm.org"
    osrm_foot_url: str = "https://routing.openstreetmap.de/routed-foot"
    graphhopper_api_key: SecretStr = SecretStr("")
    routing_timeout_seconds: float = 15.0
    road_closure_buffer_m: float = 25.0

    # --- Data ingestion -------------------------------------------------------------------
    ingestion_scheduler_enabled: bool = True
    ingestion_interval_minutes: int = 15
    region_bbox: str = "68.0,6.0,98.0,37.5"          # lon_min,lat_min,lon_max,lat_max (India)
    overpass_urls: str = ("https://overpass-api.de/api/interpreter,"
                          "https://overpass.kumi.systems/api/interpreter,"
                          "https://maps.mail.ru/osm/tools/overpass/api/interpreter")
    nominatim_url: str = "https://nominatim.openstreetmap.org"
    hazard_feed_stale_minutes: int = 90

    # --- Scoring --------------------------------------------------------------------------
    scoring_config_path: str = str(BACKEND_DIR / "app" / "recommendation" / "dssi_config.json")
    demo_mode: bool = True                           # show clearly-labelled demonstration records
    demo_scenario_region: str = "bhubaneswar"

    # --- Storage --------------------------------------------------------------------------
    storage_backend: str = Field("local", pattern="^(local|gcs)$")
    local_storage_dir: str = str(BACKEND_DIR / "storage")
    gcs_bucket: str | None = None
    max_upload_mb: int = 15

    # --- Frontend -------------------------------------------------------------------------
    frontend_dist: str = str(BACKEND_DIR.parent / "frontend" / "dist")

    @field_validator("cors_origins")
    @classmethod
    def _strip(cls, v: str) -> str:
        return ",".join(o.strip() for o in v.split(",") if o.strip())

    @property
    def cors_origin_list(self) -> list[str]:
        return [o for o in self.cors_origins.split(",") if o]

    @property
    def bbox(self) -> tuple[float, float, float, float]:
        a = [float(x) for x in self.region_bbox.split(",")]
        return a[0], a[1], a[2], a[3]

    @property
    def gemini_enabled(self) -> bool:
        return bool(self.gemini_api_key.get_secret_value())

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    def safe_summary(self) -> dict:
        return {
            "environment": self.environment,
            "database_configured": bool(self.database_url.get_secret_value()),
            "gemini_enabled": self.gemini_enabled,
            "gemini_model": self.gemini_model,
            "firebase_auth": bool(self.firebase_project_id),
            "graphhopper": bool(self.graphhopper_api_key.get_secret_value()),
            "storage_backend": self.storage_backend,
            "demo_mode": self.demo_mode,
            "scheduler": self.ingestion_scheduler_enabled,
        }


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if s.is_production and len(s.jwt_secret.get_secret_value()) < 32:
        raise RuntimeError("JWT_SECRET must be at least 32 characters in production")
    return s
