"""Esquema de la v2. Columnas reales (no JSON) para ordenar/filtrar en SQLite.

La fuente de la biblioteca es Google Drive: carpetas y archivos se identifican por su ID
de Drive (``external_id``), estable ante renombrados y movimientos.
"""
import uuid
from datetime import UTC, datetime

from sqlalchemy import BigInteger, Boolean, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UTCDateTime


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    return datetime.now(UTC)


class AppSetting(Base):
    """Preferencias y estado no secreto (clave → JSON)."""

    __tablename__ = "app_settings"
    key: Mapped[str] = mapped_column(String, primary_key=True)
    value: Mapped[str] = mapped_column(String, nullable=False)
    updated_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=_now, onupdate=_now)


class Account(Base):
    """Cuenta de Google conectada en esta instalación. Identificada por el
    ``permissionId`` de Drive (estable; se obtiene de ``about.get`` y funciona tanto
    con ``drive.readonly`` como con ``drive.file``, que no admite scopes ``openid``)."""

    __tablename__ = "accounts"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    google_permission_id: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    email: Mapped[str | None] = mapped_column(String)
    display_name: Mapped[str | None] = mapped_column(String)
    # Perfil de cliente OAuth usado (community | developer) y de permisos (full | picker)
    client_profile: Mapped[str] = mapped_column(String, nullable=False)
    access_mode: Mapped[str] = mapped_column(String, nullable=False)
    granted_scope: Mapped[str] = mapped_column(String, nullable=False, default="")
    # Token de la Changes API (no secreto), por cuenta
    changes_token: Mapped[str | None] = mapped_column(String)
    connected: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=_now)
    last_login_utc: Mapped[datetime | None] = mapped_column(UTCDateTime, default=_now)


class AuthSession(Base):
    """Sesión del navegador. Solo se guarda el SHA-256 del token de la cookie."""

    __tablename__ = "auth_sessions"
    token_hash: Mapped[str] = mapped_column(String, primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    created_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=_now)
    expires_utc: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    last_seen_utc: Mapped[datetime | None] = mapped_column(UTCDateTime, default=_now)


class UserPreference(Base):
    __tablename__ = "user_preferences"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True)
    key: Mapped[str] = mapped_column(String, primary_key=True)
    value: Mapped[str] = mapped_column(String, nullable=False)
    updated_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=_now, onupdate=_now)


class MusicFolder(Base):
    """Raíz seleccionada por el usuario: una carpeta o (modo Picker) un archivo suelto."""

    __tablename__ = "music_folders"
    __table_args__ = (UniqueConstraint("account_id", "source", "external_id", name="uq_music_folders_account_source_external"),)
    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    # NULL solo para datos heredados de entregas anteriores sin cuenta (invisibles).
    account_id: Mapped[str | None] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String, nullable=False, default="folder")  # folder | file
    source: Mapped[str] = mapped_column(String, nullable=False, default="google_drive")
    external_id: Mapped[str] = mapped_column(String, nullable=False)
    name: Mapped[str] = mapped_column(String, nullable=False)
    path: Mapped[str] = mapped_column(String, nullable=False)  # ruta de presentación
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # available | unavailable | auth_required | unknown
    status: Mapped[str] = mapped_column(String, nullable=False, default="unknown")
    status_checked_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_scan_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_scan_status: Mapped[str | None] = mapped_column(String)
    created_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=_now)
    updated_utc: Mapped[datetime | None] = mapped_column(UTCDateTime, default=_now, onupdate=_now)


class DriveFolderNode(Base):
    """Subcarpetas conocidas bajo cada raíz (para ubicar cambios incrementales)."""

    __tablename__ = "drive_folder_nodes"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True)
    external_id: Mapped[str] = mapped_column(String, primary_key=True)
    root_id: Mapped[str] = mapped_column(ForeignKey("music_folders.id", ondelete="CASCADE"), nullable=False, index=True)
    parent_external_id: Mapped[str | None] = mapped_column(String)
    name: Mapped[str] = mapped_column(String, nullable=False)
    path: Mapped[str] = mapped_column(String, nullable=False)


class Track(Base):
    __tablename__ = "tracks"
    __table_args__ = (UniqueConstraint("account_id", "source", "external_id", name="uq_tracks_account_source_external"),)
    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    account_id: Mapped[str | None] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    folder_id: Mapped[str] = mapped_column(ForeignKey("music_folders.id"), nullable=False, index=True)
    source: Mapped[str] = mapped_column(String, nullable=False, default="google_drive")
    external_id: Mapped[str] = mapped_column(String, nullable=False)
    parent_external_id: Mapped[str | None] = mapped_column(String)
    path: Mapped[str] = mapped_column(String, nullable=False)  # ruta de presentación relativa
    filename: Mapped[str] = mapped_column(String, nullable=False, default="")
    extension: Mapped[str] = mapped_column(String, nullable=False, default="")
    mime_type: Mapped[str | None] = mapped_column(String)
    # Título provisional = nombre de archivo sin extensión hasta el enriquecimiento (Entrega C).
    title: Mapped[str] = mapped_column(String, nullable=False)
    artist: Mapped[str | None] = mapped_column(String)
    album_artist: Mapped[str | None] = mapped_column(String)
    album: Mapped[str | None] = mapped_column(String)
    genre: Mapped[str | None] = mapped_column(String)
    year: Mapped[int | None] = mapped_column(Integer)
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    bitrate_kbps: Mapped[int | None] = mapped_column(Integer)
    sample_rate_hz: Mapped[int | None] = mapped_column(Integer)
    track_number: Mapped[int | None] = mapped_column(Integer)
    track_total: Mapped[int | None] = mapped_column(Integer)
    disc_number: Mapped[int | None] = mapped_column(Integer)
    disc_total: Mapped[int | None] = mapped_column(Integer)
    bits_per_sample: Mapped[int | None] = mapped_column(Integer)
    channels: Mapped[int | None] = mapped_column(Integer)
    codec: Mapped[str | None] = mapped_column(String)
    title_from_tags: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    artwork_hash: Mapped[str | None] = mapped_column(String)
    enriched_fingerprint: Mapped[str | None] = mapped_column(String)
    enriched_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    metadata_bytes_read: Mapped[int | None] = mapped_column(BigInteger)
    # pending | present | absent | error  (no se inventan portadas)
    artwork_state: Mapped[str] = mapped_column(String, nullable=False, default="pending")
    size_bytes: Mapped[int | None] = mapped_column(BigInteger)
    md5_checksum: Mapped[str | None] = mapped_column(String)
    sha256_checksum: Mapped[str | None] = mapped_column(String)
    modified_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    added_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=_now)
    updated_utc: Mapped[datetime | None] = mapped_column(UTCDateTime, default=_now)
    last_seen_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    # pending | enriched | error | needs_authorization | provisional (legado)
    enrichment_state: Mapped[str] = mapped_column(String, nullable=False, default="pending")
    metadata_error: Mapped[str | None] = mapped_column(Text)
    # available | unavailable | missing (potencialmente eliminado) | trashed | deleted (confirmado)
    availability: Mapped[str] = mapped_column(String, nullable=False, default="available")
    # synced | changed (contenido modificado desde el último enriquecimiento)
    sync_state: Mapped[str] = mapped_column(String, nullable=False, default="synced")
    missing_since_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    search_text: Mapped[str] = mapped_column(String, nullable=False, default="")


class Scan(Base):
    __tablename__ = "scans"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    account_id: Mapped[str | None] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    folder_id: Mapped[str | None] = mapped_column(ForeignKey("music_folders.id", ondelete="SET NULL"), index=True)
    # full (recorrido completo) | incremental (Changes API)
    mode: Mapped[str] = mapped_column(String, nullable=False, default="full")
    # running | completed | partial | cancelled | failed | interrupted
    status: Mapped[str] = mapped_column(String, nullable=False, default="running")
    started_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=_now)
    finished_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    files_seen: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    files_added: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    files_updated: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    files_unchanged: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    files_missing: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    api_calls: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    errors_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    errors_json: Mapped[str | None] = mapped_column(Text)
    message: Mapped[str | None] = mapped_column(Text)


class Lyrics(Base):
    """Letras de una canción: incrustadas, archivo LRC de Drive o corrección manual local."""

    __tablename__ = "lyrics"
    track_id: Mapped[str] = mapped_column(String, ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True)
    account_id: Mapped[str] = mapped_column(String, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    source: Mapped[str] = mapped_column(String, nullable=False)  # embedded | lrc_file | manual | none
    synced: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    content: Mapped[str | None] = mapped_column(Text)
    offset_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    fingerprint: Mapped[str | None] = mapped_column(String)
    error: Mapped[str | None] = mapped_column(String)
    updated_utc: Mapped[datetime | None] = mapped_column(UTCDateTime, default=_now, onupdate=_now)


class FavoriteTrack(Base):
    __tablename__ = "favorite_tracks"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True)
    track_id: Mapped[str] = mapped_column(ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True)
    created_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=_now)


class Playlist(Base):
    __tablename__ = "playlists"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String, nullable=False)
    created_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=_now)
    updated_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=_now, onupdate=_now)


class PlaylistTrack(Base):
    __tablename__ = "playlist_tracks"
    playlist_id: Mapped[str] = mapped_column(ForeignKey("playlists.id", ondelete="CASCADE"), primary_key=True)
    track_id: Mapped[str] = mapped_column(ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)


class TrackPlayStats(Base):
    __tablename__ = "track_play_stats"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True)
    track_id: Mapped[str] = mapped_column(ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True)
    play_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_played_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
