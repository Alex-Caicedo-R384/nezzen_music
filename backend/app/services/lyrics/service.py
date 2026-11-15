"""Letras por cuenta: caché local, importación y resolución acotada de solo lectura.

Una corrección manual prevalece siempre. Las fuentes automáticas se consultan en orden
embedded → LRC de igual nombre/carpeta. GET nunca consulta Drive; refresh no autoriza
descargar audio completo y no acepta rutas ni IDs de Drive del navegador.
"""
from __future__ import annotations

from collections import OrderedDict
import hashlib
import json
import threading
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy.orm import Session, sessionmaker

from app.models import AuthSession, Lyrics, Track
from app.services.drive.client import DriveClient, DriveFile, RangeIgnored, SHORTCUT_MIME, TransferLimitExceeded
from app.services.drive.errors import DriveAuthError, DriveError, DriveNotFound, DrivePermissionError, DriveRateLimited
from app.services.lyrics.parser import MAX_CONTENT_BYTES, LyricsError, ParsedLyrics, parse_lyrics
from app.services.metadata.fingerprint import fingerprint, fingerprint_values
from app.services.metadata.range_reader import ReadBudgetExceeded
from app.services.metadata.reader import UnsupportedOrCorrupt, read_metadata
from app.services.scanner.formats import stem

MAX_FOLDER_ENTRIES = 2000
MAX_AUDIO_BYTES = 8 * 1024 * 1024


class LyricsAccessError(RuntimeError):
    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code


class LyricsReadError(ValueError):
    pass


def _track(s: Session, account_id: str, track_id: str) -> Track:
    track = s.get(Track, track_id)
    if track is None or track.account_id != account_id:
        raise LyricsAccessError(404, "Canción no encontrada")
    return track


def _session(s: Session, account_id: str, raw: str | None) -> None:
    row = s.get(AuthSession, hashlib.sha256(raw.encode()).hexdigest()) if raw and len(raw) <= 200 else None
    if row is None or row.account_id != account_id or row.expires_utc <= datetime.now(UTC):
        raise LyricsAccessError(401, "La sesión terminó. Inicia sesión de nuevo.")


def _revision(row: Lyrics | None) -> tuple | None:
    if row is None:
        return None
    return (row.source, row.content, row.synced, row.offset_ms, row.fingerprint, row.error, row.updated_utc)


def _cache_fingerprint(track: Track, source: str) -> str:
    audio_fingerprint = fingerprint(track)
    if source not in ("lrc_file", "none"):
        return audio_fingerprint
    # La asociación y la ausencia de un sidecar dependen también de nombre/carpeta.
    context = json.dumps([audio_fingerprint, track.filename, track.parent_external_id], separators=(",", ":"))
    return "context:" + hashlib.sha256(context.encode("utf-8")).hexdigest()


def _output(track: Track, row: Lyrics | None) -> dict:
    out = {"track_id": track.id, "status": "not_loaded", "source": row.source if row else None,
           "synced": False, "content": None, "lines": [], "offset_ms": row.offset_ms if row else 0,
           "error": None, "updated_utc": row.updated_utc if row else None}
    if row is None or (row.source != "manual" and row.fingerprint != _cache_fingerprint(track, row.source)):
        return out
    out.update(content=row.content, synced=row.synced, error=row.error)
    if row.content:
        try:
            parsed = parse_lyrics(row.content, "lrc" if row.synced else "text")
        except LyricsError:
            out.update(status="error", error="Las letras guardadas no tienen un formato válido.")
            return out
        out["lines"] = [{"time_ms": line.time_ms, "text": line.text} | ({} if line.words is None else {"words": [
            {"start_ms": w.start_ms, "end_ms": w.end_ms, "text": w.text} for w in line.words
        ]}) for line in parsed.lines]
    out["status"] = "error" if row.error else ("available" if row.content else "none")
    return out


def cache_embedded(s: Session, track: Track, content: str | None, error: str | None = None) -> None:
    """Aprovecha etiquetas ya leídas: no consulta Drive ni declara ausente un LRC.
    Las correcciones y errores existentes se conservan hasta un refresh explícito.
    """
    if s.info.get("lyrics_memory_only", False):
        return
    row = s.get(Lyrics, track.id)
    if row is not None and (row.source == "manual" or row.error):
        return
    if content is None and error is None:
        return
    parsed = None
    if content is not None:
        try:
            parsed = parse_lyrics(content)
        except LyricsError:
            error = "Las letras incrustadas no tienen un formato válido o superan el límite."
    if row is None:
        row = Lyrics(track_id=track.id, account_id=track.account_id, source="embedded", offset_ms=0)
        s.add(row)
    if parsed is not None:
        row.source, row.content, row.synced = "embedded", parsed.content, parsed.synced
    row.error = error
    row.fingerprint = _cache_fingerprint(track, row.source)


@dataclass(frozen=True)
class _Snapshot:
    external_id: str
    filename: str
    parent_id: str | None
    size: int
    fingerprint: str
    availability: str
    source: str
    revision: tuple | None
    reset_generation: int


def _safe_error(exc: Exception) -> str:
    if isinstance(exc, LyricsReadError):
        return str(exc)
    if isinstance(exc, DriveAuthError):
        return "No se pudo autorizar la lectura en Google Drive. Vuelve a conectar tu cuenta."
    if isinstance(exc, DrivePermissionError):
        return "No hay permiso para leer las letras o el archivo en Google Drive."
    if isinstance(exc, DriveNotFound):
        return "El archivo ya no está disponible o no está autorizado en Google Drive."
    if isinstance(exc, DriveRateLimited):
        return "Se alcanzó un límite de Google Drive. Inténtalo más tarde."
    if isinstance(exc, (ReadBudgetExceeded, RangeIgnored)):
        return "Las etiquetas no se pudieron leer dentro del límite parcial. No se descargó el audio completo."
    if isinstance(exc, UnsupportedOrCorrupt):
        return "No se pudieron leer las etiquetas del archivo de audio."
    if isinstance(exc, (LyricsError, UnicodeError)):
        return "Las letras no tienen un formato o una codificación válidos."
    if isinstance(exc, TransferLimitExceeded):
        return "El archivo LRC supera el límite de 128 KiB."
    return "No se pudieron obtener las letras de Google Drive. Inténtalo de nuevo."


def _name(value: str) -> str:
    return unicodedata.normalize("NFC", value).casefold()


def _remote_identity(file: DriveFile) -> tuple:
    return (file.id, file.md5, file.sha256, file.size, file.modified, file.name, file.parents, file.trashed, file.mime_type)


def _require_unchanged(before: DriveFile, after: DriveFile) -> None:
    if _remote_identity(before) != _remote_identity(after):
        raise LyricsAccessError(409, "El archivo cambió en Google Drive durante la lectura. Sincroniza la biblioteca y vuelve a intentarlo.")


class LyricsService:
    def __init__(self, factory: sessionmaker[Session], max_metadata_bytes: int = MAX_AUDIO_BYTES, *, persist_content: bool = True) -> None:
        self._persist_content = persist_content
        self._memory: OrderedDict[tuple[str, str], Lyrics] = OrderedDict()
        self._factory = factory
        self._max_metadata_bytes = min(MAX_AUDIO_BYTES, max_metadata_bytes)
        self._reset_generations: dict[tuple[str, str], int] = {}
        self._reset_lock = threading.Lock()

    def _row(self, s: Session, account_id: str, track_id: str) -> Lyrics | None:
        if self._persist_content:
            return s.get(Lyrics, track_id)
        with self._reset_lock:
            row = self._memory.get((account_id, track_id))
            if row is None:
                return None
            return Lyrics(**{name: getattr(row, name) for name in
                ('track_id', 'account_id', 'source', 'content', 'synced', 'offset_ms', 'fingerprint', 'error', 'updated_utc')})

    def _remember(self, row: Lyrics) -> None:
        if self._persist_content:
            return
        row.updated_utc = datetime.now(UTC)
        with self._reset_lock:
            key = (row.account_id, row.track_id)
            self._memory[key] = row
            self._memory.move_to_end(key)
            while len(self._memory) > 64:
                self._memory.popitem(last=False)

    def _reset_generation(self, account_id: str, track_id: str) -> int:
        with self._reset_lock:
            return self._reset_generations.get((account_id, track_id), 0)

    def read(self, account_id: str, track_id: str) -> dict:
        with self._factory() as s:
            return _output(_track(s, account_id, track_id), self._row(s, account_id, track_id))

    def save_manual(self, account_id: str, track_id: str, raw: str | None, content: str, format: str) -> dict:
        if not self._persist_content:
            raise LyricsAccessError(409, "Revisa y confirma la escritura en la canción de Drive; no se guardan letras locales.")
        parsed = parse_lyrics(content, format)
        if not parsed.content.strip():
            raise LyricsError("Las letras no pueden estar vacías.")
        with self._factory.begin() as s:
            s.connection().exec_driver_sql("BEGIN IMMEDIATE")
            _session(s, account_id, raw)
            track = _track(s, account_id, track_id)
            row = self._row(s, account_id, track_id)
            if row is None:
                row = Lyrics(track_id=track_id, account_id=account_id, offset_ms=0)
                if self._persist_content:
                    s.add(row)
            row.source, row.content, row.synced = "manual", parsed.content, parsed.synced
            row.fingerprint, row.error = None, None
            self._remember(row)
            s.flush()
            return _output(track, row)

    def offset(self, account_id: str, track_id: str, raw: str | None, offset_ms: int) -> dict:
        with self._factory.begin() as s:
            s.connection().exec_driver_sql("BEGIN IMMEDIATE")
            _session(s, account_id, raw)
            track = _track(s, account_id, track_id)
            row = self._row(s, account_id, track_id)
            if row is None:
                raise LyricsAccessError(404, "No hay letras guardadas para ajustar.")
            row.offset_ms = offset_ms
            self._remember(row)
            s.flush()
            return _output(track, row)

    def reset(self, account_id: str, track_id: str, raw: str | None) -> dict:
        with self._factory.begin() as s:
            s.connection().exec_driver_sql("BEGIN IMMEDIATE")
            _session(s, account_id, raw)
            track = _track(s, account_id, track_id)
            row = self._row(s, account_id, track_id)
            if row is not None and self._persist_content:
                s.delete(row)
            # También invalida una lectura inicial cuyo snapshot aún no tenía fila.
            with self._reset_lock:
                key = (account_id, track_id)
                self._memory.pop(key, None)
                self._reset_generations[key] = self._reset_generations.get(key, 0) + 1
            return _output(track, None)

    def refresh(self, account_id: str, track_id: str, raw: str | None, client: DriveClient) -> dict:
        with self._factory() as s:
            track = _track(s, account_id, track_id)
            row = self._row(s, account_id, track_id)
            if row is not None and row.source == "manual":
                return _output(track, row)
            snap = _Snapshot(track.external_id, track.filename, track.parent_external_id, track.size_bytes or 0,
                             fingerprint(track), track.availability, track.source, _revision(row),
                             self._reset_generation(account_id, track_id))
        parsed, source, error = None, "none", None
        try:
            if snap.source != "google_drive" or snap.availability != "available":
                raise LyricsReadError("El archivo no está disponible para obtener letras de Google Drive.")
            before = client.get_file(snap.external_id)
            parent = before.parents[0] if before.parents else None
            if (fingerprint_values(before.md5, before.size, before.modified) != snap.fingerprint
                    or before.name != snap.filename or parent != snap.parent_id or before.trashed
                    or before.is_folder or before.mime_type == SHORTCUT_MIME):
                raise LyricsAccessError(409, "La canción cambió en Google Drive. Sincroniza la biblioteca antes de obtener sus letras.")
            try:
                parsed, source = self._resolve(snap, client)
            finally:
                _require_unchanged(before, client.get_file(snap.external_id))
        except (DriveError, LyricsError, LyricsReadError, ReadBudgetExceeded, UnsupportedOrCorrupt, UnicodeError) as exc:
            error = _safe_error(exc)
        # No se mantiene una transacción SQLite abierta durante las lecturas remotas.
        # BEGIN IMMEDIATE serializa esta revalidación con ediciones, offsets y borrados.
        with self._factory.begin() as s:
            s.connection().exec_driver_sql("BEGIN IMMEDIATE")
            _session(s, account_id, raw)
            track = _track(s, account_id, track_id)
            if fingerprint(track) != snap.fingerprint or (track.external_id, track.filename, track.parent_external_id) != (snap.external_id, snap.filename, snap.parent_id):
                raise LyricsAccessError(409, "La canción cambió durante la lectura. Vuelve a obtener sus letras.")
            row = self._row(s, account_id, track_id)
            if _revision(row) != snap.revision or self._reset_generation(account_id, track_id) != snap.reset_generation:
                return _output(track, row)  # respeta correcciones, desfase, reset o refresh posteriores
            if row is None:
                row = Lyrics(track_id=track_id, account_id=account_id, source="none", offset_ms=0)
                if self._persist_content:
                    s.add(row)
            if error is None:
                row.source = source
                row.content = parsed.content if parsed else None
                row.synced = parsed.synced if parsed else False
                row.fingerprint = _cache_fingerprint(track, source)
            elif row.fingerprint is None:
                row.fingerprint = _cache_fingerprint(track, row.source)
            row.error = error
            self._remember(row)
            s.flush()
            out = _output(track, row)
            if error is not None:
                out.update(status="error", error=error)
            return out

    def _resolve(self, snap: _Snapshot, client: DriveClient) -> tuple[ParsedLyrics | None, str]:
        if snap.source != "google_drive" or snap.availability != "available":
            raise LyricsReadError("El archivo no está disponible para obtener letras de Google Drive.")
        embedded_error = None
        try:
            if snap.size <= 0:
                raise UnsupportedOrCorrupt("Tamaño desconocido")
            result = read_metadata(lambda start, end: client.read_range(snap.external_id, start, end), snap.size,
                                   max_bytes=self._max_metadata_bytes, filename=snap.filename)
            if result.lyrics_content is not None:
                return parse_lyrics(result.lyrics_content), "embedded"
            embedded_error = result.lyrics_error
        except (ReadBudgetExceeded, RangeIgnored, UnsupportedOrCorrupt, LyricsError) as exc:
            embedded_error = _safe_error(exc)
        sidecar = self._sidecar(snap, client)
        if sidecar is not None:
            return sidecar, "lrc_file"
        if embedded_error:
            raise LyricsReadError(embedded_error)
        return None, "none"

    def _sidecar(self, snap: _Snapshot, client: DriveClient) -> ParsedLyrics | None:
        parent = snap.parent_id
        if parent is None:
            file = client.get_file(snap.external_id)
            parent = file.parents[0] if file.parents else None
        if parent is None:
            return None
        expected, matches = _name(stem(snap.filename) + ".lrc"), []
        for i, file in enumerate(client.list_children(parent)):
            if i >= MAX_FOLDER_ENTRIES:
                raise LyricsReadError("La carpeta supera el límite de 2.000 elementos para buscar su LRC.")
            if _name(file.name) == expected and not file.is_folder and not file.trashed and file.mime_type != SHORTCUT_MIME:
                matches.append(file)
        if len(matches) > 1:
            raise LyricsReadError("Hay varios archivos LRC con el mismo nombre; no se puede elegir uno con seguridad.")
        if not matches:
            return None
        file = matches[0]
        if file.size is not None and file.size > MAX_CONTENT_BYTES:
            raise LyricsReadError("El archivo LRC supera el límite de 128 KiB.")
        before = client.get_file(file.id)
        _require_unchanged(file, before)
        # Solo el sidecar pequeño: nunca se usa este método para descargar audio.
        try:
            data = client.download_limited(file.id, MAX_CONTENT_BYTES)
        finally:
            _require_unchanged(before, client.get_file(file.id))
        encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
        return parse_lyrics(data.decode(encoding, errors="strict"), "lrc")
