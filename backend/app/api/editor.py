from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.orm import Session
import httpx
from mutagen import MutagenError

from app.services.auth.accounts import SESSION_COOKIE
from app.api.deps import current_account, db, drive_client
from app.models import Account
from app.services.drive.client import DriveClient
from app.services.drive.errors import DriveError
from app.services.editor import providers, service
from app.services.editor.writer import FIELDS
from app.services.lyrics.parser import parse_lyrics

router = APIRouter(tags=['editor'])
AccountDep = Annotated[Account, Depends(current_account)]
SessionDep = Annotated[Session, Depends(db)]


class CoverRef(BaseModel):
    model_config = ConfigDict(extra='forbid')
    release_id: UUID
    image_id: str = Field(pattern=r'^\d{1,24}$')


class EditInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    changes: dict[str, str] = Field(default_factory=dict, max_length=6)
    cover: CoverRef | None = None
    target: Literal['drive', 'local'] = 'drive'

    @field_validator('changes')
    @classmethod
    def validate_changes(cls, changes: dict[str, str]) -> dict[str, str]:
        if not changes.keys() <= FIELDS:
            raise ValueError('Etiqueta no admitida')
        for key, value in changes.items():
            if '\x00' in value or not value.strip() or len(value.encode()) > (128 * 1024 if key == 'lyrics' else 1000):
                raise ValueError('Texto vacío, inválido o demasiado largo')
            if key == 'year' and (not value.isascii() or not value.isdigit() or not 1000 <= int(value) <= 2999):
                raise ValueError('Año inválido')
        return changes


class Confirmation(BaseModel):
    model_config = ConfigDict(extra='forbid')
    token: str = Field(min_length=20, max_length=100)
    confirmed: Literal[True]


def call(fn, *args):
    try:
        return fn(*args)
    except service.EditError as exc:
        raise HTTPException(exc.status, str(exc)) from None
    except (ValueError, MutagenError) as exc:
        raise HTTPException(422, str(exc)) from None
    except (httpx.HTTPError, DriveError, KeyError, TypeError):
        raise HTTPException(502, 'El proveedor no está disponible. Inténtalo de nuevo.') from None


@router.get('/editor/search')
def search(account: AccountDep, kind: Literal['metadata', 'lyrics'], q: str = Query(min_length=2, max_length=200)):
    return call(providers.musicbrainz if kind == 'metadata' else providers.lyrics, q)


@router.get('/editor/covers/{release_id}')
def covers(release_id: UUID, account: AccountDep):
    return call(providers.covers, str(release_id))


@router.get('/editor/cover/{release_id}/{image_id}')
def cover(release_id: UUID, image_id: str, account: AccountDep):
    data = call(providers.cover_bytes, str(release_id), image_id)
    return Response(data, media_type='image/png' if data[:8] == b'\x89PNG\r\n\x1a\n' else 'image/jpeg', headers={'Cache-Control': 'private, max-age=600'})


class LyricsPreview(BaseModel):
    content: str = Field(max_length=128 * 1024)


@router.post('/editor/lyrics-preview')
def lyrics_preview(body: LyricsPreview, account: AccountDep):
    from dataclasses import asdict
    return asdict(call(parse_lyrics, body.content))


@router.post('/tracks/{track_id}/edit/preview')
def preview(track_id: str, body: EditInput, s: SessionDep, account: AccountDep):
    return call(service.preview, s, account, track_id, body.changes, body.cover.model_dump(mode='json') if body.cover else None, body.target)


@router.delete('/editor/preview/{token}', status_code=204)
def discard(token: str, account: AccountDep):
    service.discard(token, account.id)


@router.post('/tracks/{track_id}/edit/confirm')
def confirm(track_id: str, body: Confirmation, request: Request, s: SessionDep, account: AccountDep,
            remote: Annotated[DriveClient, Depends(drive_client)]):
    return call(service.save_drive, s, account, track_id, body.token, remote, request.app.state.artwork, request.cookies.get(SESSION_COOKIE), getattr(request.app.state, 'head_cache', None))


@router.post('/tracks/{track_id}/edit/local')
async def local(track_id: str, request: Request, s: SessionDep, account: AccountDep,
                token: str = Query(max_length=100), confirmed: Literal['true'] = Query(), extension: Literal['mp3', 'flac'] = Query(),
                remote: Annotated[DriveClient, Depends(drive_client)] = None):
    try:
        prepared = await service.prepare_local(s, account, track_id, token, extension, request.stream(), remote)
    except service.EditError as exc:
        raise HTTPException(exc.status, str(exc)) from None
    except (ValueError, MutagenError):
        raise HTTPException(422, 'El archivo o los cambios no son válidos.') from None
    return TemporaryDownload(prepared, filename=f'editado.{extension}')


class TemporaryDownload(FileResponse):
    def __init__(self, prepared: service.PreparedDownload, **kwargs):
        super().__init__(prepared.path, **kwargs)
        self.prepared = prepared

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.prepared.cleanup()


@router.get('/editor/word-lyrics')
def word_lyrics(account: AccountDep, title: str = Query(min_length=1, max_length=200), artist: str = Query(min_length=1, max_length=200),
                album: str = Query(default='', max_length=200), duration: float = Query(default=0, ge=0, le=6000)):
    return call(providers.word_lyrics, title, artist, album, duration)


@router.get('/editor/lyrics/search')
async def search_lyrics_modular(
    account: AccountDep,
    q: str = Query(default='', max_length=200),
    title: str = Query(default='', max_length=200),
    artist: str = Query(default='', max_length=200),
    album: str = Query(default='', max_length=200),
    duration: float = Query(default=0.0, ge=0, le=6000),
    isrc: str | None = Query(default=None, max_length=50),
    provider: str | None = Query(default=None, max_length=50),
):
    from app.services.lyrics.providers import get_default_aggregator
    aggregator = get_default_aggregator()
    try:
        candidates = await aggregator.search(
            query=q,
            title=title,
            artist=artist,
            album=album,
            duration=duration,
            isrc=isrc,
        )
        if provider:
            candidates = [c for c in candidates if c.source.lower() == provider.lower()]
        return [c.to_dict() for c in candidates]
    except Exception as exc:
        raise HTTPException(502, 'El proveedor no está disponible. Inténtalo de nuevo.') from None


@router.get('/tracks/{track_id}/edit/picker-auth')
def picker_auth(track_id: str, request: Request, response: Response, s: SessionDep, account: AccountDep,
                remote: Annotated[DriveClient, Depends(drive_client)] = None):
    track = service.track_for(s, account.id, track_id)
    token = None
    try:
        token = request.app.state.oauth.access_token(account.id)
    except Exception:
        pass
    client = None
    try:
        client = request.app.state.oauth.client(account.client_profile)
    except Exception:
        pass
    client_id = client.client_id if client else None
    app_id = request.app.state.settings.google_project_number
    picker_key = request.app.state.settings.google_picker_api_key
    response.headers["Cache-Control"] = "no-store"
    has_write = service.has_write_scope(account.granted_scope)
    has_full = "https://www.googleapis.com/auth/drive" in (account.granted_scope or "").split()
    can_edit, can_modify_content, is_app_authorized = None, None, None
    if remote and track.source == 'google_drive':
        try:
            res = remote._request('GET', f'https://www.googleapis.com/drive/v3/files/{track.external_id}',
                params={'fields': 'capabilities(canEdit,canModifyContent),isAppAuthorized', 'supportsAllDrives': 'true'})
            data = res.json()
            caps = data.get('capabilities', {})
            can_edit = caps.get('canEdit')
            can_modify_content = caps.get('canModifyContent')
            is_app_authorized = True if has_full else data.get('isAppAuthorized')
        except Exception:
            pass
    if has_full:
        is_app_authorized = True
    return {
        'file_id': track.external_id,
        'access_token': token,
        'app_id': app_id,
        'api_key': picker_key.get_secret_value() if picker_key else None,
        'client_id': client_id,
        'has_write_scope': has_write,
        'has_full_scope': has_full,
        'can_edit': can_edit,
        'can_modify_content': can_modify_content,
        'is_app_authorized': is_app_authorized,
    }

