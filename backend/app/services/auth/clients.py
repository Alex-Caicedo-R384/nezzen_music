"""Perfiles de cliente OAuth y modos de acceso a Drive.

Perfiles:
- ``community``: un único cliente "App de escritorio" registrado por el mantenedor del
  proyecto. Google trata a las apps instaladas como clientes públicos ("se asume que no
  pueden guardar secretos"), así que el ID (y el secreto no confidencial que Google emite
  para este tipo) pueden distribuirse con la app. Se carga de ``oauth-community.json``,
  que NO se versiona: lo inyecta la distribución oficial. Sin archivo → perfil pendiente.
- ``developer``: credenciales propias del usuario (``NEZZEN_GOOGLE_CLIENT_*``).

Modos de acceso:
- ``full``: ``drive.readonly`` (restringido). Recorre carpetas completas y detecta
  archivos nuevos.
- ``picker``: ``drive.file`` (no sensible) + Google Picker para apps instaladas. El
  usuario elige archivos/carpetas; Google solo autoriza lo elegido.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel, Field, ValidationError

from app.core.config import DRIVE_FILE, DRIVE_READONLY, Settings

ACCESS_MODES: dict[str, dict] = {
    "full": {"scopes": [DRIVE_READONLY], "picker": False},
    "picker": {"scopes": [DRIVE_FILE], "picker": True},
}


@dataclass(frozen=True)
class OAuthClient:
    profile: str  # community | developer
    client_id: str
    client_secret: str | None  # None = cliente público sin secreto
    client_type: str  # web | desktop
    access_mode: str  # full | picker
    redirect_uri: str
    verified: bool = False  # el mantenedor declara completada la verificación de Google
    privacy_url: str | None = None

    @property
    def scopes(self) -> list[str]:
        return ACCESS_MODES[self.access_mode]["scopes"]

    @property
    def uses_picker(self) -> bool:
        return ACCESS_MODES[self.access_mode]["picker"]

    def __repr__(self) -> str:  # nunca imprimir el secreto
        return f"OAuthClient(profile={self.profile!r}, type={self.client_type!r}, mode={self.access_mode!r})"


class CommunityFile(BaseModel):
    client_id: str = Field(pattern=r"^[0-9A-Za-z._-]+\.apps\.googleusercontent\.com$")
    client_secret: str | None = None
    client_type: str = Field(default="desktop", pattern="^desktop$")  # solo cliente público
    access_mode: str = Field(default="picker", pattern="^(full|picker)$")
    verified: bool = False
    privacy_url: str | None = None


@dataclass(frozen=True)
class ProfileStatus:
    profile: str
    available: bool
    reason: str | None
    client: OAuthClient | None


def _community(settings: Settings) -> ProfileStatus:
    path: Path = settings.community_oauth_file
    if not path.is_file():
        return ProfileStatus("community", False, "El cliente OAuth comunitario aún no está registrado ni distribuido.", None)
    try:
        cfg = CommunityFile.model_validate(json.loads(path.read_text("utf-8")))
    except (OSError, ValueError, ValidationError):
        return ProfileStatus("community", False, "El archivo de configuración comunitaria no es válido.", None)
    client = OAuthClient("community", cfg.client_id, cfg.client_secret, "desktop", cfg.access_mode,
                         settings.oauth_redirect_uri, cfg.verified, cfg.privacy_url)
    return ProfileStatus("community", True, None, client)


def _developer(settings: Settings) -> ProfileStatus:
    if not settings.developer_configured:
        return ProfileStatus("developer", False, "Faltan NEZZEN_GOOGLE_CLIENT_ID (y el secreto si el cliente es web).", None)
    secret = settings.google_client_secret.get_secret_value() if settings.google_client_secret else None
    client = OAuthClient("developer", settings.google_client_id or "", secret or None, settings.google_client_type,
                         settings.google_access_mode, settings.oauth_redirect_uri)
    return ProfileStatus("developer", True, None, client)


def load_profiles(settings: Settings) -> dict[str, ProfileStatus]:
    return {"community": _community(settings), "developer": _developer(settings)}
