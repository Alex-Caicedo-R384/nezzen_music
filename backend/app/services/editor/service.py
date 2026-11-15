"""One-file editor: bounded memory, temporary disk, explicit previews and confirmation."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from collections.abc import AsyncIterable
import asyncio
from datetime import UTC, datetime
import hashlib
from pathlib import Path
import secrets
import shutil
import tempfile
import threading
import time

import httpx
from sqlalchemy.orm import Session

from app.core.config import DRIVE_FILE
from app.services.auth.accounts import resolve_session
from app.models import Account, Track, Lyrics
from app.services.artwork import ArtworkCache
from app.services.audio.head_cache import HeadCache
from app.services.drive.client import API, DriveClient, DriveFile, FILE_FIELDS
from app.services.editor import providers
from app.services.editor.writer import AUDIO_MIME, LYRICS_FORMATS, write_tags
from app.services.lyrics.parser import parse_lyrics
from app.services.metadata.fingerprint import fingerprint
from app.services.text import build_search_text

MAX_FILE = 256 * 1024 * 1024
_EDIT_LOCK = threading.Lock()
_PREVIEW_LOCK = threading.Lock()
_PREVIEWS: dict[str, Preview] = {}


class EditError(ValueError):
    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.status = status


@dataclass
class Preview:
    account_id: str
    track_id: str
    revision: str
    changes: dict[str, str]
    cover: bytes | None
    expires: float
    target: str


def track_for(s: Session, account_id: str, track_id: str) -> Track:
    track = s.get(Track, track_id)
    if track is None or track.account_id != account_id:
        raise EditError('Canción no encontrada.', 404)
    return track


def preview(s: Session, account: Account, track_id: str, changes: dict[str, str], cover_ref: dict | None, target: str) -> dict:
    track = track_for(s, account.id, track_id)
    extension = track.extension.lower().lstrip('.')
    if extension not in LYRICS_FORMATS:
        raise EditError('Este formato no admite escritura de letras segura. AAC sin contenedor necesita una conversión explícita a M4A.')
    if extension not in ('mp3', 'flac') and (set(changes) != {'lyrics'} or cover_ref is not None):
        raise EditError('Para este formato selecciona únicamente las letras.')
    if not changes and cover_ref is None:
        raise EditError('Selecciona al menos un cambio.')
    if target == 'drive':
        if track.source != 'google_drive':
            raise EditError('Selecciona el archivo local para editarlo.')
        if not has_write_scope(account.granted_scope):
            raise EditError('Esta conexión es de solo lectura. Usa el modo Picker con permiso drive.file para autorizar este archivo, o edita una copia local.', 403)
    parsed = parse_lyrics(changes['lyrics']) if 'lyrics' in changes else None
    cover = providers.cover_bytes(**cover_ref) if cover_ref else None
    entry = Preview(account.id, track.id, fingerprint(track), dict(changes), cover, time.monotonic() + 600, target)
    token = secrets.token_urlsafe(32)
    with _PREVIEW_LOCK:
        for key in list(_PREVIEWS):
            if _PREVIEWS[key].expires < time.monotonic():
                del _PREVIEWS[key]
        if len(_PREVIEWS) >= 8:
            raise EditError('Hay demasiadas vistas previas abiertas. Cierra o espera diez minutos.', 429)
        _PREVIEWS[token] = entry
    return {'token': token, 'changes': {key: {'before': (s.get(Lyrics, track.id).content if s.get(Lyrics, track.id) else None) if key == 'lyrics' else getattr(track, key, None), 'after': value} for key, value in changes.items()},
            'cover': bool(cover), 'lines': [asdict(line) for line in parsed.lines] if parsed else [],
            'target': target, 'expires_in': 600}


def get_preview(token: str, account_id: str, track_id: str, target: str, consume: bool = False) -> Preview:
    with _PREVIEW_LOCK:
        item = _PREVIEWS.get(token)
        if not item or item.account_id != account_id or item.track_id != track_id or item.expires < time.monotonic() or item.target != target:
            raise EditError('La vista previa caducó o ya se usó. Revisa los cambios de nuevo.', 409)
        if consume:
            del _PREVIEWS[token]
        return item


def discard(token: str, account_id: str) -> None:
    with _PREVIEW_LOCK:
        if token in _PREVIEWS and _PREVIEWS[token].account_id == account_id:
            del _PREVIEWS[token]


WRITE_SCOPES = (DRIVE_FILE, "https://www.googleapis.com/auth/drive")


def has_write_scope(granted: str | None) -> bool:
    scopes = (granted or "").split()
    return any(s in scopes for s in WRITE_SCOPES)


def _extract_drive_error(response: httpx.Response) -> tuple[str, str]:
    reason, message = "", ""
    try:
        body = response.json()
        error = body.get("error", {})
        message = str(error.get("message", "")).strip()
        errors = error.get("errors")
        if isinstance(errors, list) and errors:
            reason = str(errors[0].get("reason", "")).strip()
    except Exception:
        pass
    # Sanitizar estrictamente: nunca exponer tokens ni credenciales
    sanitized = []
    for word in message.split():
        lower = word.lower()
        if any(sec in lower for sec in ("bearer", "token", "secret", "key", "password")):
            sanitized.append("[redacted]")
        elif len(word) > 40 and not ("-" in word and len(word) < 45):
            sanitized.append("[redacted]")
        else:
            sanitized.append(word)
    return reason, " ".join(sanitized)


def _format_drive_save_error(status_code: int, reason: str, message: str) -> str:
    if status_code == 401:
        return f"Google Drive rechazó la autenticación (HTTP 401: {reason or 'no autorizado'}). La sesión expiró; vuelve a iniciar sesión."
    if status_code == 403:
        if reason in ("insufficientPermissions", "insufficientFilePermissions"):
            return (
                f"Google Drive rechazó la modificación por falta de permisos (HTTP 403: {reason}). "
                "La conexión o el archivo no tiene permisos de escritura; autoriza con Google Picker (drive.file) o usa la edición local."
            )
        if reason == "appNotAuthorizedToFile":
            return (
                "Google Drive denegó la edición (HTTP 403: appNotAuthorizedToFile). "
                "La aplicación no está autorizada para este archivo bajo drive.file (isAppAuthorized=false). Elige el archivo con Google Picker o usa edición local."
            )
        if reason in ("rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"):
            return f"Cuota de Google Drive excedida temporalmente (HTTP 403: {reason}). Inténtalo de nuevo en unos minutos."
        return f"Google Drive denegó el acceso (HTTP 403: {reason or message or 'prohibido'}). Comprueba los permisos o usa la edición local."
    if status_code == 404:
        return (
            f"El archivo no se encontró en Google Drive o la aplicación no tiene acceso (HTTP 404: {reason or 'notFound'}). "
            "Con el permiso drive.file solo se pueden editar archivos seleccionados en Google Picker."
        )
    if status_code == 412:
        return "Otro cliente modificó el archivo en Google Drive (HTTP 412: condición previa fallida). No se sobrescribió."
    if status_code >= 500:
        return f"Google Drive no está disponible temporalmente (HTTP {status_code}: {reason or message or 'error del servidor'}). Inténtalo de nuevo más tarde."
    return f"Google Drive rechazó la actualización del archivo (HTTP {status_code}: {reason or message or 'error'})."


def _metadata(remote: DriveClient, external_id: str, has_full_scope: bool = False) -> tuple[DriveFile, str]:
    response = remote._request(
        'GET',
        f'{API}/files/{external_id}',
        params={'fields': FILE_FIELDS + ',capabilities(canEdit,canModifyContent),isAppAuthorized,headRevisionId,version', 'supportsAllDrives': 'true'}
    )
    data = response.json()
    capabilities = data.get('capabilities', {})
    if capabilities.get('canEdit') is False or capabilities.get('canModifyContent') is False:
        raise EditError('Tu cuenta de Google no tiene permisos de edición sobre este archivo en Drive (canEdit=false o canModifyContent=false).', 403)
    if not has_full_scope and data.get('isAppAuthorized') is False:
        raise EditError(
            'La aplicación no está autorizada para modificar este archivo en Drive (isAppAuthorized=false). '
            'Se requiere autorización mediante Google Picker (permiso drive.file) o usar la edición local.',
            403
        )
    if not capabilities.get('canEdit', True) and 'capabilities' in data:
        raise EditError('No tienes permiso para modificar este archivo.', 403)
    etag = response.headers.get('etag') or data.get('etag') or data.get('headRevisionId') or data.get('version') or data.get('md5Checksum') or data.get('modifiedTime')
    if not etag:
        raise EditError('Drive no proporcionó una revisión condicional segura; usa la edición local.', 409)
    return DriveFile.from_api(data), str(etag)


def save_drive(s: Session, account: Account, track_id: str, token: str, remote: DriveClient, artwork: ArtworkCache, raw_session: str | None, head_cache: HeadCache | None = None) -> dict:
    if not has_write_scope(account.granted_scope):
        raise EditError('Se requiere permiso drive.file o drive para este archivo.', 403)
    if not _EDIT_LOCK.acquire(blocking=False):
        raise EditError('Ya hay una edición en curso. Inténtalo después.', 409)
    try:
        item = get_preview(token, account.id, track_id, 'drive', consume=True)
        track = track_for(s, account.id, track_id)
        if track.source != 'google_drive' or track.availability != 'available' or fingerprint(track) != item.revision:
            raise EditError('La canción cambió; vuelve a revisar los cambios.', 409)
        has_full_scope = "https://www.googleapis.com/auth/drive" in (account.granted_scope or "").split()
        file, etag = _metadata(remote, track.external_id, has_full_scope=has_full_scope)
        if file.trashed or not file.size or file.size > MAX_FILE or not file.md5:
            raise EditError('Archivo no disponible, sin checksum o mayor de 256 MiB.')
        if file.md5 != track.md5_checksum or file.size != track.size_bytes:
            raise EditError('El archivo cambió en Drive. Sincroniza y revisa de nuevo.', 409)
        with tempfile.TemporaryDirectory(prefix='nezzen-edit-') as temp:
            path = Path(temp) / ('audio.' + track.extension.lower().lstrip('.'))
            if shutil.disk_usage(temp).free < file.size * 2 + 32 * 1024 * 1024:
                raise EditError('No hay suficiente espacio temporal.', 507)
            digest = hashlib.md5()
            count = 0
            headers = {'If-Match': etag} if (etag.startswith('"') or etag.startswith('W/')) else {}
            response = remote._request('GET', f'{API}/files/{track.external_id}', params={'alt': 'media'}, headers=headers, stream=True)
            try:
                with path.open('wb') as output:
                    for chunk in response.iter_bytes(256 * 1024):
                        count += len(chunk)
                        if count > file.size or count > MAX_FILE:
                            raise EditError('La descarga excede el tamaño previsto.')
                        output.write(chunk)
                        digest.update(chunk)
            finally:
                response.close()
            if count != file.size or digest.hexdigest() != file.md5:
                raise EditError('La descarga no coincide con el original.', 409)
            write_tags(path, item.changes, item.cover)
            # Prepare cache before irreversible upload. Original remains untouched on failure.
            artwork_hash = artwork.store(account.id, item.cover) if item.cover else None
            _, current_etag = _metadata(remote, track.external_id, has_full_scope=has_full_scope)
            if current_etag != etag:
                raise EditError('El archivo cambió durante la edición.', 409)
            s.expire_all()
            active = resolve_session(s, raw_session)
            if active is None or active.id != account.id or not has_write_scope(active.granted_scope):
                raise EditError('La sesión o el permiso cambió. No se escribió el archivo.', 401)
            track = track_for(s, active.id, track_id)
            if fingerprint(track) != item.revision:
                raise EditError('La canción cambió durante la edición.', 409)
            size = path.stat().st_size
            def chunks():
                with path.open('rb') as source:
                    while chunk := source.read(256 * 1024):
                        yield chunk
            # A conditional streaming PATCH is atomic at Drive; do not blindly retry writes.
            patch_headers = {
                'Authorization': f'Bearer {remote.token_provider(False)}',
                'Content-Type': AUDIO_MIME[path.suffix.lstrip('.')],
                'Content-Length': str(size),
            }
            if etag.startswith('"') or etag.startswith('W/'):
                patch_headers['If-Match'] = etag
            try:
                response = remote.http.patch(f'https://www.googleapis.com/upload/drive/v3/files/{track.external_id}',
                    params={'uploadType': 'media', 'supportsAllDrives': 'true', 'fields': FILE_FIELDS},
                    headers=patch_headers,
                    content=chunks(), timeout=httpx.Timeout(180, connect=15))
            except httpx.HTTPError as exc:
                raise EditError(f'Error de red al conectar con Drive ({type(exc).__name__}). Sincroniza esta canción antes de reintentar.', 502) from None
            if response.status_code == 401:
                try:
                    new_token = remote.token_provider(True)
                    patch_headers['Authorization'] = f'Bearer {new_token}'
                    response = remote.http.patch(f'https://www.googleapis.com/upload/drive/v3/files/{track.external_id}',
                        params={'uploadType': 'media', 'supportsAllDrives': 'true', 'fields': FILE_FIELDS},
                        headers=patch_headers,
                        content=chunks(), timeout=httpx.Timeout(180, connect=15))
                except Exception:
                    pass
            if response.status_code == 412:
                raise EditError('Otro cliente modificó el archivo en Google Drive (HTTP 412: condición previa fallida). No se sobrescribió.', 409)
            if response.status_code >= 400:
                reason, msg = _extract_drive_error(response)
                detail = _format_drive_save_error(response.status_code, reason, msg)
                raise EditError(detail, 403 if response.status_code == 403 else (409 if response.status_code in (404, 412) else 502))
            if head_cache is not None:
                head_cache.invalidate(account.id, track.id)
            updated = DriveFile.from_api(response.json())
            for key, value in item.changes.items():
                if key != 'lyrics':
                    setattr(track, key, int(value) if key == 'year' else value)
            if 'title' in item.changes:
                track.title_from_tags = True
            track.size_bytes, track.md5_checksum, track.sha256_checksum = updated.size, updated.md5, updated.sha256
            track.modified_utc = updated.modified
            track.updated_utc = datetime.now(UTC)
            track.enriched_fingerprint = fingerprint(track)
            track.search_text = build_search_text(track.title, track.artist, track.album, track.album_artist, track.genre, track.filename)
            if artwork_hash:
                track.artwork_hash, track.artwork_state = artwork_hash, 'present'
            if 'lyrics' in item.changes:
                row = s.get(Lyrics, track.id)
                if row is not None:
                    s.delete(row)  # Drive es la fuente; no guardar una copia de la letra editada.
            try:
                s.commit()
                if head_cache is not None:
                    head_cache.invalidate(account.id, track.id)
            except Exception:
                s.rollback()
                raise EditError('Drive se actualizó, pero el índice local no. Sincroniza la canción; no repitas la escritura.', 500) from None
        return {'saved': True}
    finally:
        _EDIT_LOCK.release()


@dataclass
class PreparedDownload:
    path: Path
    temporary: tempfile.TemporaryDirectory

    def cleanup(self) -> None:
        try:
            self.temporary.cleanup()
        finally:
            _EDIT_LOCK.release()


async def prepare_local(s: Session, account: Account, track_id: str, token: str, extension: str,
                        chunks: AsyncIterable[bytes], remote: DriveClient | None = None) -> PreparedDownload:
    track = track_for(s, account.id, track_id)
    if not _EDIT_LOCK.acquire(blocking=False):
        raise EditError('Ya hay una edición en curso.', 409)
    temporary = None
    try:
        item = get_preview(token, account.id, track_id, 'local', consume=True)
        temporary = tempfile.TemporaryDirectory(prefix='nezzen-local-edit-')
        path = Path(temporary.name) / f'audio.{extension}'
        count = 0
        with path.open('wb') as output:
            async for chunk in chunks:
                count += len(chunk)
                if count > MAX_FILE:
                    raise EditError('El archivo supera 256 MiB.', 413)
                if shutil.disk_usage(temporary.name).free < len(chunk) + 32 * 1024 * 1024:
                    raise EditError('No hay suficiente espacio temporal.', 507)
                await asyncio.to_thread(output.write, chunk)
        if count == 0 and remote is not None and track.source == 'google_drive':
            if shutil.disk_usage(temporary.name).free < (track.size_bytes or 0) * 2 + 32 * 1024 * 1024:
                raise EditError('No hay suficiente espacio temporal.', 507)
            def download_from_drive():
                response = remote._request('GET', f'{API}/files/{track.external_id}', params={'alt': 'media'}, stream=True)
                c = 0
                try:
                    with path.open('wb') as output:
                        for chunk in response.iter_bytes(256 * 1024):
                            c += len(chunk)
                            if c > MAX_FILE:
                                raise EditError('El archivo supera 256 MiB.', 413)
                            output.write(chunk)
                finally:
                    response.close()
                return c
            count = await asyncio.to_thread(download_from_drive)
        if count == 0:
            raise EditError('El archivo está vacío o no se seleccionó.', 422)
        await asyncio.to_thread(write_tags, path, item.changes, item.cover)
        return PreparedDownload(path, temporary)
    except BaseException:
        if temporary is not None:
            temporary.cleanup()
        _EDIT_LOCK.release()
        raise
