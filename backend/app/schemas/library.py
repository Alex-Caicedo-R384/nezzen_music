from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

Availability = Literal["available", "unavailable", "missing", "trashed", "deleted"]
MetadataState = Literal["pending", "enriched", "error", "needs_authorization", "provisional"]
LyricsKind = Literal["enhanced", "synced", "plain", "none"]
Format = Literal["mp3", "flac", "wav", "m4a", "aac", "ogg", "opus"]
SortField = Literal[
    "title", "artist", "album", "duration_ms", "genre", "year", "modified_utc", "added_utc", "extension", "size_bytes", "availability",
    "track_number", "bitrate_kbps", "sample_rate_hz", "album_order",
]


DRIVE_ID = r"^[A-Za-z0-9_-]{1,200}$"


class DriveStatusOut(BaseModel):
    configured: bool
    connected: bool
    email: str | None
    scopes: list[str]
    connected_utc: str | None
    redirect_uri: str
    changes_token_saved: bool


class DriveItemOut(BaseModel):
    id: str
    name: str
    is_folder: bool
    mime_type: str
    size: int | None
    modified_utc: datetime | None
    is_audio: bool
    registered: bool = False


class DriveBrowseOut(BaseModel):
    folder_id: str
    items: list[DriveItemOut]
    audio_count: int


class FolderIn(BaseModel):
    external_id: str = Field(pattern=DRIVE_ID)
    sync_now: bool = True


class FolderPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    enabled: bool | None = None


class FolderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    source: str
    kind: str
    external_id: str
    name: str
    path: str
    enabled: bool
    status: str
    status_checked_utc: datetime | None
    last_scan_utc: datetime | None
    last_scan_status: str | None
    created_utc: datetime | None
    track_count: int = 0
    missing_count: int = 0


class ScanStartIn(BaseModel):
    # incremental = Changes API (o completa si aún no hay token); full = recorrido completo
    mode: Literal["incremental", "full"] = "incremental"
    folder_id: str | None = None  # solo para full; None = todas las habilitadas


class ScanErrorOut(BaseModel):
    path: str
    error: str


class ScanJobOut(BaseModel):
    id: str
    mode: str
    status: str
    phase: str
    folder_ids: list[str]
    folders_done: int
    current_folder_id: str | None
    current_dir: str | None
    dirs_seen: int
    files_seen: int
    files_added: int
    files_updated: int
    files_unchanged: int
    files_missing: int
    api_calls: int
    errors_count: int
    errors: list[ScanErrorOut]
    started_utc: datetime
    finished_utc: datetime | None
    message: str | None


class ScanOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    folder_id: str | None
    mode: str
    status: str
    started_utc: datetime | None
    finished_utc: datetime | None
    files_seen: int
    files_added: int
    files_updated: int
    files_unchanged: int
    files_missing: int
    api_calls: int
    errors_count: int
    message: str | None


class TrackOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    folder_id: str
    source: str = "google_drive"
    title: str
    title_is_provisional: bool = True
    filename: str
    extension: str
    artist: str | None
    album_artist: str | None
    album: str | None
    genre: str | None
    year: int | None
    duration_ms: int | None
    bitrate_kbps: int | None
    sample_rate_hz: int | None
    track_number: int | None = None
    track_total: int | None = None
    disc_number: int | None = None
    disc_total: int | None = None
    bits_per_sample: int | None = None
    channels: int | None = None
    codec: str | None = None
    artwork_state: str
    artwork_hash: str | None = None
    provisional_title: str = ""
    parent_external_id: str | None = None
    size_bytes: int | None
    modified_utc: datetime | None
    added_utc: datetime | None
    enrichment_state: str
    availability: str
    sync_state: str


class TrackDetailOut(TrackOut):
    path: str
    source: str
    external_id: str
    mime_type: str | None
    md5_checksum: str | None
    sha256_checksum: str | None
    folder_name: str = ""
    last_seen_utc: datetime | None
    missing_since_utc: datetime | None
    metadata_error: str | None
    enriched_utc: datetime | None = None
    metadata_bytes_read: int | None = None


class TrackPage(BaseModel):
    items: list[TrackOut]
    total: int
    offset: int
    limit: int


class CountItem(BaseModel):
    value: str
    count: int


class LibraryStats(BaseModel):
    total: int
    visible: int
    total_size_bytes: int
    total_duration_ms: int
    by_availability: list[CountItem]
    by_metadata: list[CountItem]
    by_format: list[CountItem]
    folders: int
    last_scan_utc: datetime | None


class FilterOptions(BaseModel):
    artists: list[CountItem]
    albums: list[CountItem]
    genres: list[CountItem]
    formats: list[CountItem]
    availability: list[CountItem]
    metadata: list[CountItem]
    lyrics: list[CountItem] = []


class PreferenceOut(BaseModel):
    key: str
    value: Any
    updated_utc: datetime | None


class PreferenceIn(BaseModel):
    value: Any


# --- Agrupaciones (E5) ---------------------------------------------------------------------

class CoverRef(BaseModel):
    """Una portada real del grupo: se sirve con /api/tracks/{track_id}/artwork."""
    track_id: str
    hash: str


class AlbumGroup(BaseModel):
    album: str | None  # None = «Sin álbum» (un único grupo)
    artist: str | None  # artista del álbum (o de la pista si falta)
    tracks: int
    duration_ms: int
    year: int | None
    cover: CoverRef | None


class ArtistGroup(BaseModel):
    artist: str | None  # None = «Artista desconocido»
    tracks: int
    albums: int
    covers: list[CoverRef]


class GenreGroup(BaseModel):
    genre: str | None  # None = «Sin género»
    tracks: int
    artists: int
    cover: CoverRef | None


class AlbumPage(BaseModel):
    items: list[AlbumGroup]
    total: int
    offset: int
    limit: int


class ArtistPage(BaseModel):
    items: list[ArtistGroup]
    total: int
    offset: int
    limit: int


class GenrePage(BaseModel):
    items: list[GenreGroup]
    total: int
    offset: int
    limit: int


class ValuePage(BaseModel):
    items: list[CountItem]
    total: int
    offset: int
    limit: int


class DuplicateTrackOut(TrackOut):
    """Canción dentro de un grupo de posibles duplicados (con su ubicación para compararlas)."""
    path: str
    folder_name: str = ""


class DuplicateGroupOut(BaseModel):
    id: str
    kind: str
    reason: str
    tracks: list[DuplicateTrackOut]


class DuplicatePage(BaseModel):
    items: list[DuplicateGroupOut]
    total: int
    offset: int
    limit: int
    counts: dict[str, int]
