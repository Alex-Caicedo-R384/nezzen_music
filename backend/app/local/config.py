from pathlib import Path

from app.core.config import BACKEND_ROOT, Settings, default_data_dir


def local_settings(data_dir: Path | None = None) -> Settings:
    """La configuración privada es externa. El transporte local no es configurable."""
    root = (data_dir or default_data_dir()).resolve()
    origin = "http://127.0.0.1:8765"
    settings = Settings(
        _env_file=root / "settings.env", _env_file_encoding="utf-8-sig",
        data_dir=root, secrets_dir=root / "secrets",
        host="127.0.0.1", port=8765, lyrics_memory_only=True,
        frontend_url=origin, oauth_redirect_uri=origin + "/api/auth/google/callback",
        allowed_hosts=["127.0.0.1"], cors_origins=[origin],
        frontend_dist=BACKEND_ROOT.parent / "frontend" / "dist",
        community_oauth_file=root / "oauth-community.json",
    )
    # Se conserva la preferencia por cuenta. Este interruptor es del runtime local:
    # activo salvo que settings.env o el entorno lo desactiven de forma explícita.
    import os
    from dotenv import dotenv_values

    values = dotenv_values(root / "settings.env", encoding="utf-8-sig")
    enabled = os.environ.get("NEZZEN_ENRICH_AUTO", values.get("NEZZEN_ENRICH_AUTO", "true"))
    settings.enrich_auto = str(enabled).lower() in {"1", "true", "yes", "on"}
    if "NEZZEN_AUDIO_HEAD_DISK_CACHE_MB" not in os.environ and "NEZZEN_AUDIO_HEAD_DISK_CACHE_MB" not in values:
        settings.audio_head_disk_cache_mb = 2048  # arranque rápido de lo ya escuchado
    if "NEZZEN_ENRICH_HIDE_PENDING_SECONDS" not in os.environ and "NEZZEN_ENRICH_HIDE_PENDING_SECONDS" not in values:
        settings.enrich_hide_pending_seconds = 600  # lo nuevo aparece ya con sus metadatos
    return settings
