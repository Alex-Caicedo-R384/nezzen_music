"""Configuración local. La exposición se limita a localhost mediante la publicación de
puertos de Docker Compose (``127.0.0.1:...``); dentro del contenedor Uvicorn escucha en
``0.0.0.0`` para ser alcanzable a través del puerto publicado."""
import os
import sys
from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

APP_VERSION = "0.4.0"

DRIVE_READONLY = "https://www.googleapis.com/auth/drive.readonly"
DRIVE_FILE = "https://www.googleapis.com/auth/drive.file"
BACKEND_ROOT = Path(__file__).resolve().parents[2]


def default_data_dir() -> Path:
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
        return base / "NezzenMusicV2"
    base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    return base / "nezzen-music-v2"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="NEZZEN_", env_file=None)

    host: str = "127.0.0.1"
    port: int = 8765
    data_dir: Path = Field(default_factory=default_data_dir)
    # Tokens OAuth: fuera de SQLite y del repositorio (volumen dedicado en Docker).
    secrets_dir: Path | None = None
    # Defensa contra DNS rebinding: solo se aceptan estas cabeceras Host.
    allowed_hosts: list[str] = ["127.0.0.1", "localhost", "backend"]
    cors_origins: list[str] = ["http://127.0.0.1:5173", "http://localhost:5173"]
    frontend_dist: Path = Path(__file__).resolve().parents[3] / "frontend" / "dist"

    # --- OAuth modo Developer (credenciales propias, BYO). Nunca se registran en logs. ---
    google_client_id: str | None = None
    google_client_secret: SecretStr | None = None
    google_picker_api_key: SecretStr | None = None
    google_project_number: str | None = Field(default=None, pattern=r"^[0-9]*$")
    # web = cliente "Aplicación web" (secreto confidencial); desktop = "App de escritorio"
    google_client_type: str = Field(default="web", pattern="^(web|desktop)$")
    # full = drive.readonly (sincroniza carpetas completas); picker = drive.file + Google Picker
    google_access_mode: str = Field(default="full", pattern="^(full|picker)$")
    # --- OAuth modo Community: cliente "App de escritorio" registrado por el mantenedor.
    # Se lee de un archivo no versionado que inyecta la distribución oficial. ---
    community_oauth_file: Path = BACKEND_ROOT / "config" / "oauth-community.json"
    oauth_redirect_uri: str = "http://127.0.0.1:5173/api/auth/google/callback"
    frontend_url: str = "http://127.0.0.1:5173"
    session_days: int = 30

    lyrics_memory_only: bool = True
    # Tope (MiB) de la caché en disco con el inicio (1 MiB) de las canciones ya escuchadas,
    # para que arranquen sin esperar a Drive tras reiniciar. 0 = solo memoria.
    audio_head_disk_cache_mb: int = Field(default=0, ge=0, le=65536)

    sync_batch_size: int = 500
    # Enriquecimiento (Entrega C)
    enrich_concurrency: int = Field(default=3, ge=1, le=8)
    enrich_max_bytes_per_file: int = 8 * 1024 * 1024
    enrich_max_full_download: int = 300 * 1024 * 1024
    enrich_max_tracks_per_job: int = 1000
    # Cola automática: prioriza lo visible; presupuesto de transferencia por sesión
    enrich_auto: bool = True  # interruptor global (además de la preferencia por cuenta)
    # 4 lecturas parciales simultáneas: cada canción espera sobre todo la latencia de Drive
    # (2–3 peticiones Range pequeñas), así que más paralelismo ≈ más canciones por minuto.
    # El backoff ante 429/errores sigue protegiendo la cuota.
    enrich_auto_concurrency: int = Field(default=4, ge=1, le=8)
    # Con la cola automática activa: segundos que una canción nueva sin metadatos espera
    # oculta antes de listarse con su nombre de archivo (0 = mostrarla siempre al instante).
    enrich_hide_pending_seconds: int = Field(default=0, ge=0, le=3600)
    enrich_session_budget: int = 512 * 1024 * 1024
    enrich_error_threshold: int = 5
    enrich_backoff_base: float = 30.0
    drive_page_size: int = 1000
    drive_max_retries: int = 5
    drive_backoff_base: float = 1.0

    @property
    def database_path(self) -> Path:
        return self.data_dir / "nezzen_v2.db"

    @property
    def secrets_path(self) -> Path:
        return self.secrets_dir or self.data_dir / "secrets"

    @property
    def legacy_token_path(self) -> Path:
        """Token único de la Entrega B (sin cuentas)."""
        return self.secrets_path / "google_token.json"

    @property
    def cache_dir(self) -> Path:
        return self.data_dir / "cache"

    @property
    def developer_configured(self) -> bool:
        if not self.google_client_id:
            return False
        if self.google_client_type == "web":  # un cliente web sin secreto no puede canjear códigos
            return bool(self.google_client_secret and self.google_client_secret.get_secret_value())
        return True


@lru_cache
def get_settings() -> Settings:
    return Settings()
