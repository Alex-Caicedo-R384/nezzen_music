from __future__ import annotations

import asyncio
import logging
import threading
import time
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated

import httpx

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response, StreamingResponse
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import current_account, db
from app.api.errors import drive_http_error
from app.models import Account, MusicFolder, Track
from app.services.library.duplicates import dismiss, find_duplicates, restore_all
from app.schemas.library import (
    DuplicatePage,
    DuplicateTrackOut,
    AlbumPage,
    ArtistPage,
    Availability,
    GenrePage,
    ValuePage,
    FilterOptions,
    Format,
    LibraryStats,
    LyricsKind,
    MetadataState,
    SortField,
    TrackDetailOut,
    TrackOut,
    TrackPage,
)
from app.services.audio.head_cache import HEAD_BYTES, HeadCache
from app.services.audio.stream import AUDIO_MIME, RangeNotSatisfiable, parse_range
from app.services.drive.errors import DriveError
from app.services.scanner.formats import stem
from app.services.library.queries import (
    GROUP_SORTS, MAX_IDS, VALUE_FIELDS, TrackFilters, count_tracks, distinct_values, filter_options, list_albums, list_artists,
    list_genres, list_tracks, ordered_ids, position_of, stats,
)

_log = logging.getLogger("uvicorn.error")  # visible en los registros del contenedor
router = APIRouter(tags=["library"])


def _extra(t: Track) -> dict:
    return {"title_is_provisional": not t.title_from_tags, "provisional_title": stem(t.filename)}


def _track_out(t: Track) -> TrackOut:
    return TrackOut.model_validate(t).model_copy(update=_extra(t))


@dataclass
class TrackQuery:
    filters: TrackFilters
    sort: str
    order: str


def track_query(
    account: Annotated[Account, Depends(current_account)],
    sort: SortField = "modified_utc",
    order: str = Query(default="desc", pattern="^(asc|desc)$"),
    q: str | None = Query(default=None, max_length=200),
    artist: str | None = Query(default=None, max_length=300),
    album: str | None = Query(default=None, max_length=300),
    genre: str | None = Query(default=None, max_length=200),
    format: Annotated[list[Format] | None, Query()] = None,  # noqa: A002
    availability: Annotated[list[Availability] | None, Query()] = None,
    metadata: Annotated[list[MetadataState] | None, Query()] = None,
    lyrics: Annotated[list[LyricsKind] | None, Query()] = None,
    modified_from: datetime | None = None,
    modified_to: datetime | None = None,
    duration_min: int | None = Query(default=None, ge=0, description="segundos"),
    duration_max: int | None = Query(default=None, ge=0, description="segundos"),
    folder_id: str | None = Query(default=None, max_length=64),
    # Identidad exacta de una agrupación (Álbumes, Artistas, Géneros). '' = sin valor.
    album_key: str | None = Query(default=None, max_length=300),
    album_artist_key: str | None = Query(default=None, max_length=300),
    artist_key: str | None = Query(default=None, max_length=300),
    genre_key: str | None = Query(default=None, max_length=200),
) -> TrackQuery:
    """Mismos filtros y orden para la tabla, la localización y la cola automática."""
    f = TrackFilters(
        account_id=account.id, q=q, artist=artist, album=album, genre=genre, formats=list(format or []), availability=list(availability or []),
        metadata=list(metadata or []), lyrics=list(lyrics or []), modified_from=modified_from, modified_to=modified_to,
        duration_min_ms=duration_min * 1000 if duration_min is not None else None,
        duration_max_ms=duration_max * 1000 if duration_max is not None else None, folder_id=folder_id,
        album_key=album_key, album_artist_key=album_artist_key, artist_key=artist_key, genre_key=genre_key,
    )
    return TrackQuery(f, sort, order)


@router.get("/tracks", response_model=TrackPage)
def get_tracks(
    s: Annotated[Session, Depends(db)],
    tq: Annotated[TrackQuery, Depends(track_query)],
    offset: int = Query(default=0, ge=0, le=10_000_000),
    limit: int = Query(default=200, ge=1, le=500),
) -> TrackPage:
    items, total = list_tracks(s, tq.filters, tq.sort, tq.order, offset, limit)
    return TrackPage(items=[_track_out(t) for t in items], total=total, offset=offset, limit=limit)


@router.get("/tracks/search", response_model=TrackPage)
def search_tracks(
    s: Annotated[Session, Depends(db)],
    account: Annotated[Account, Depends(current_account)],
    q: str = Query(min_length=1, max_length=200),
    offset: int = Query(default=0, ge=0, le=1_000_000),
    limit: int = Query(default=30, ge=1, le=100),
) -> TrackPage:
    """Búsqueda global (Ctrl+K): toda la biblioteca de la cuenta, sin tocar los filtros de
    la tabla. Sin distinguir mayúsculas ni acentos; título, archivo, artista, álbum,
    artista del álbum y género. Orden: título, luego artista."""
    f = TrackFilters(account_id=account.id, q=q)
    items, total = list_tracks(s, f, "title", "asc", offset, limit)
    return TrackPage(items=[_track_out(t) for t in items], total=total, offset=offset, limit=limit)


class IdsOut(BaseModel):
    ids: list[str]
    total: int
    truncated: bool


@router.get("/tracks/ids", response_model=IdsOut)
def get_track_ids(s: Annotated[Session, Depends(db)], tq: Annotated[TrackQuery, Depends(track_query)]) -> IdsOut:
    """IDs en el orden y filtros dados, con total real y aviso si se limita la cola."""
    ids = ordered_ids(s, tq.filters, tq.sort, tq.order, MAX_IDS + 1)
    truncated = len(ids) > MAX_IDS
    total = count_tracks(s, tq.filters) if truncated else len(ids)
    return IdsOut(ids=ids[:MAX_IDS], total=total, truncated=truncated)


class PositionOut(BaseModel):
    index: int | None  # None: los filtros actuales ocultan la canción
    total: int
    visible_without_filters: int | None = None  # posición en «Todas las canciones» con el mismo orden


@router.get("/tracks/{track_id}/position", response_model=PositionOut)
def get_track_position(track_id: str, s: Annotated[Session, Depends(db)], tq: Annotated[TrackQuery, Depends(track_query)]) -> PositionOut:
    """Posición de una canción en el orden y filtros actuales (para desplazar la tabla
    virtualizada hasta ella sin depender del DOM)."""
    t = s.get(Track, track_id)
    if t is None or t.account_id != tq.filters.account_id:
        raise HTTPException(404, "Canción no encontrada")
    index, total = position_of(s, tq.filters, tq.sort, tq.order, track_id)
    out = PositionOut(index=index, total=total)
    if index is None:
        out.visible_without_filters, _ = position_of(s, TrackFilters(account_id=tq.filters.account_id), tq.sort, tq.order, track_id)
    return out


@router.get("/tracks/by-ids", response_model=list[TrackOut])
def get_tracks_by_ids(s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)],
                      ids: Annotated[list[str], Query(max_length=500)]) -> list[TrackOut]:
    """Filas concretas (p. ej. recién enriquecidas) para actualizar la tabla sin recargar páginas."""
    rows = s.scalars(select(Track).where(Track.account_id == account.id, Track.id.in_(ids)))
    return [_track_out(t) for t in rows]


@router.get("/tracks/{track_id}", response_model=TrackDetailOut)
def get_track(track_id: str, s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> TrackDetailOut:
    t = s.get(Track, track_id)
    if t is None or t.account_id != account.id:
        raise HTTPException(404, "Canción no encontrada")
    folder = s.get(MusicFolder, t.folder_id)
    return TrackDetailOut.model_validate(t).model_copy(
        update={**_extra(t), "folder_name": folder.name if folder else ""}
    )


def _head_cache(request: Request) -> HeadCache:
    cache = getattr(request.app.state, "head_cache", None)
    if cache is None:
        cache = request.app.state.head_cache = HeadCache()
    return cache


@router.post("/tracks/{track_id}/prefetch", status_code=204)
async def prefetch_track(track_id: str, request: Request, s: Annotated[Session, Depends(db)],
                         account: Annotated[Account, Depends(current_account)]) -> Response:
    """Lee por Range solo el inicio (≤ 512 KiB) de la próxima canción para que empiece sin
    espera. Solo lectura; idempotente; los errores se ignoran (el stream normal sigue igual)."""
    t = s.get(Track, track_id)
    if t is None or t.source != "google_drive" or t.account_id != account.id or not t.size_bytes or t.availability in ("deleted", "trashed", "missing"):
        return Response(status_code=204)
    cache = _head_cache(request)
    pend = cache.begin(account.id, t.id, t.size_bytes)
    if pend is not None:
        client = request.app.state.client_factory(threading.Event(), account.id)
        want = min(t.size_bytes, HEAD_BYTES)

        def fill() -> bool:
            resp = client.open_media(t.external_id, f"bytes=0-{want - 1}")
            try:
                if resp.status_code != 206:
                    return False
                for chunk in resp.iter_bytes(64 * 1024):
                    pend.append(chunk[: want - len(pend.buf)])
                    if len(pend.buf) >= want:
                        break
                return len(pend.buf) >= want
            finally:
                resp.close()

        ok = False
        try:
            ok = await run_in_threadpool(fill)
        except Exception:  # noqa: BLE001
            pass
        finally:
            cache.finish(account.id, t.id, t.size_bytes, ok, expected=pend)
    return Response(status_code=204)


@router.get("/tracks/{track_id}/stream")
async def stream_track(track_id: str, request: Request, s: Annotated[Session, Depends(db)],
                       account: Annotated[Account, Depends(current_account)]) -> StreamingResponse:
    """Streaming progresivo desde Drive (Entrega D) con soporte de un rango ``bytes=``.

    - Solo canciones de la cuenta de la sesión; nunca rutas ni IDs arbitrarios. Los tokens
      se quedan en el backend (el cliente de Drive renueva el access token ante un 401).
    - Nada se carga entero en memoria: se reenvían bloques de 64 KiB y el cuerpo se limita
      a la longitud anunciada.
    - Cancelación: al cerrar el navegador la conexión (cambio de canción, seek), el
      generador se cierra y se corta también la conexión con Drive.
    - Si Drive ignorase ``Range`` se responde 200 con el archivo completo (válido en HTTP),
      nunca un 206 con contenido incorrecto.
    """
    t = s.get(Track, track_id)
    if t is None or t.source != "google_drive" or t.account_id != account.id:
        raise HTTPException(404, "Canción no encontrada")
    if t.availability in ("deleted", "trashed", "missing"):
        raise HTTPException(410, "La canción no está disponible en Drive.")
    size, ext, file_id = t.size_bytes or 0, t.extension, t.external_id
    account_id, track_pk = account.id, t.id  # el cuerpo se genera con la sesión ya cerrada
    try:
        rng = parse_range(request.headers.get("range"), size)
    except RangeNotSatisfiable as exc:
        raise HTTPException(416, "Rango no satisfacible", headers={"Content-Range": f"bytes */{size}"}) from exc
    # Inicio ya precargado (siguiente canción): respuesta inmediata, sin esperar a Drive.
    hc = _head_cache(request)
    head = hc.get(account.id, t.id, size) if rng and rng.start == 0 and size else None
    pend = hc.pending(account.id, t.id, size) if rng and rng.start == 0 and size and head is None else None
    if head is not None or pend is not None:
        _log.info("stream %s inicio=%s", t.id[:8], "cache" if head is not None else "precarga-en-curso")
        return _head_then_rest(request, account.id, file_id, ext, size, rng, head, pend)
    client = request.app.state.client_factory(threading.Event(), account.id)
    try:
        t_drive = time.perf_counter()
        upstream = await run_in_threadpool(client.open_media, file_id, rng.header() if rng else None)
        _log.info("stream %s drive rango=%s primer byte %.0f ms", t.id[:8], rng.header() if rng else "-", (time.perf_counter() - t_drive) * 1000)
    except DriveError as exc:
        raise drive_http_error(exc) from exc

    if rng and upstream.status_code == 200:
        rng = None  # Drive ignoró el rango: se sirve completo con 200
    limit = rng.length if rng else (size or None)

    async def body():  # noqa: ANN202
        it = upstream.iter_bytes(64 * 1024)
        sent = 0
        # Reproducción en frío desde el inicio: al pasar se guarda el primer tramo para la próxima vez.
        want = min(size, HEAD_BYTES) if size and (rng is None or rng.start == 0) and (limit is None or limit >= min(size, HEAD_BYTES)) else 0
        keep = bytearray()
        try:
            while limit is None or sent < limit:
                try:
                    chunk = await run_in_threadpool(next, it, None)
                except (httpx.HTTPError, DriveError):
                    break  # error de red con Drive a mitad: se corta (el navegador reintenta con Range)
                if not chunk:
                    break
                if limit is not None and sent + len(chunk) > limit:
                    chunk = chunk[: limit - sent]
                sent += len(chunk)
                if want and len(keep) < want:
                    keep += chunk[: want - len(keep)]
                    if len(keep) >= want:
                        hc.put(account_id, track_pk, size, bytes(keep))
                        keep = bytearray()
                        want = 0
                yield chunk
        finally:
            # Síncrono a propósito: bajo cancelación un ``await`` aquí también se cancelaría y
            # la conexión con Drive quedaría abierta. Cerrar el socket es inmediato.
            upstream.close()

    headers = {"Accept-Ranges": "bytes", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
    if rng:
        headers |= {"Content-Range": rng.content_range(size), "Content-Length": str(rng.length)}
    elif size:
        headers["Content-Length"] = str(size)
    return _ClosingStreamingResponse(body(), on_close=upstream.close, status_code=206 if rng else 200,
                                     media_type=AUDIO_MIME.get(ext, "application/octet-stream"), headers=headers)


def _head_then_rest(request: Request, account_id: str, file_id: str, ext: str, size: int, rng, head: bytes | None, pend) -> StreamingResponse:  # noqa: ANN001
    """Una respuesta continua: primero los bytes del inicio (ya en caché, o según llegan
    de la precarga en curso) y después el resto desde Drive. La lectura del resto se lanza
    en cuanto sale el primer bloque, así su latencia se solapa con la reproducción; nunca
    se vuelve a leer el inicio."""
    state: dict = {"task": None, "up": None}

    async def body():  # noqa: ANN202
        sent = 0
        first = True
        if head is not None:
            source = [head[: rng.length]]
        else:
            source = None
        while sent < rng.length:
            if source is not None:
                if not source:
                    break
                chunk = source.pop(0)
            else:
                chunk = await run_in_threadpool(pend.read_from, sent)
                if not chunk:
                    break  # terminó (o se agotó la espera): se sigue desde Drive
                chunk = chunk[: rng.length - sent]
            for i in range(0, len(chunk), 64 * 1024):
                piece = chunk[i : i + 64 * 1024]
                sent += len(piece)
                yield piece
                if first:
                    first = False
                    expected = min(rng.length, HEAD_BYTES)
                    if expected < rng.length:
                        client = request.app.state.client_factory(threading.Event(), account_id)
                        state["task"] = asyncio.ensure_future(run_in_threadpool(client.open_media, file_id, f"bytes={expected}-{rng.end}"))
                        state["from"] = expected
        if sent >= rng.length:
            return
        task = state["task"]
        if task is None or state.get("from") != sent:
            if task is not None:
                task.add_done_callback(lambda t: t.exception() is None and t.result().close())
            client = request.app.state.client_factory(threading.Event(), account_id)
            task = asyncio.ensure_future(run_in_threadpool(client.open_media, file_id, f"bytes={sent}-{rng.end}"))
            state["task"] = task
        try:
            up = await task
        except Exception:  # noqa: BLE001 — el navegador reintenta con Range desde aquí
            return
        state["up"] = up
        if up.status_code != 206:
            return  # Drive ignoró el rango: se corta; el navegador pide de nuevo con Range
        it = up.iter_bytes(64 * 1024)
        while sent < rng.length:
            try:
                chunk = await run_in_threadpool(next, it, None)
            except (httpx.HTTPError, DriveError):
                break
            if not chunk:
                break
            chunk = chunk[: rng.length - sent]
            sent += len(chunk)
            yield chunk

    def close() -> None:
        if state["up"] is not None:
            state["up"].close()
        task = state["task"]
        if task is not None and not task.done():
            task.add_done_callback(lambda t: t.exception() is None and t.result().close())

    return _ClosingStreamingResponse(body(), on_close=close, status_code=206, media_type=AUDIO_MIME.get(ext, "application/octet-stream"),
                                     headers={"Accept-Ranges": "bytes", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
                                              "Content-Range": rng.content_range(size), "Content-Length": str(rng.length)})


class _ClosingStreamingResponse(StreamingResponse):
    """Cierra la conexión con Drive al terminar la respuesta por cualquier motivo. Si el
    navegador se desconecta mientras se envía un bloque, Starlette cancela la tarea fuera
    del generador y su ``finally`` no llega a ejecutarse."""

    def __init__(self, *args, on_close, **kwargs) -> None:  # noqa: ANN001, ANN002, ANN003
        super().__init__(*args, **kwargs)
        self._on_close = on_close

    async def __call__(self, scope, receive, send) -> None:  # noqa: ANN001
        try:
            await super().__call__(scope, receive, send)
        finally:
            self._on_close()


@router.get("/library/stats", response_model=LibraryStats)
def library_stats(s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> dict:
    data = stats(s, account.id)
    for k in ("by_availability", "by_metadata", "by_format"):
        data[k] = [{"value": v, "count": c} for v, c in data[k]]
    return data


@router.get("/library/filter-options", response_model=FilterOptions)
def library_filter_options(s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> dict:
    return {k: [{"value": v, "count": c} for v, c in rows] for k, rows in filter_options(s, account.id).items()}


# --- Agrupaciones (E5): paginadas y agregadas en SQLite; nunca toda la biblioteca -----------

def _group_args(sort: str, order: str) -> None:
    if sort not in GROUP_SORTS:
        raise HTTPException(422, "Orden no válido")


@router.get("/library/albums", response_model=AlbumPage)
def library_albums(
    s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)],
    q: str | None = Query(default=None, max_length=200), sort: str = "name",
    order: str = Query(default="asc", pattern="^(asc|desc)$"),
    offset: int = Query(default=0, ge=0), limit: int = Query(default=60, ge=1, le=200),
) -> dict:
    _group_args(sort, order)
    items, total = list_albums(s, account.id, q, sort, order, offset, limit)
    return {"items": items, "total": total, "offset": offset, "limit": limit}


@router.get("/library/artists", response_model=ArtistPage)
def library_artists(
    s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)],
    q: str | None = Query(default=None, max_length=200), sort: str = "name",
    order: str = Query(default="asc", pattern="^(asc|desc)$"),
    offset: int = Query(default=0, ge=0), limit: int = Query(default=60, ge=1, le=200),
) -> dict:
    _group_args(sort, order)
    items, total = list_artists(s, account.id, q, sort, order, offset, limit)
    return {"items": items, "total": total, "offset": offset, "limit": limit}


@router.get("/library/genres", response_model=GenrePage)
def library_genres(
    s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)],
    q: str | None = Query(default=None, max_length=200), sort: str = "tracks",
    order: str = Query(default="desc", pattern="^(asc|desc)$"),
    offset: int = Query(default=0, ge=0), limit: int = Query(default=100, ge=1, le=200),
) -> dict:
    _group_args(sort, order)
    items, total = list_genres(s, account.id, q, sort, order, offset, limit)
    return {"items": items, "total": total, "offset": offset, "limit": limit}


@router.get("/library/values", response_model=ValuePage)
def library_values(
    s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)],
    field: str = Query(pattern="^(artist|album|genre)$"), q: str | None = Query(default=None, max_length=200),
    offset: int = Query(default=0, ge=0), limit: int = Query(default=50, ge=1, le=200),
) -> dict:
    """Valores de los filtros con búsqueda y paginación: sustituye al tope fijo de 500."""
    assert field in VALUE_FIELDS
    rows, total = distinct_values(s, account.id, field, q, offset, limit)
    return {"items": [{"value": v, "count": c} for v, c in rows], "total": total, "offset": offset, "limit": limit}


@router.get("/library/duplicates", response_model=DuplicatePage)
def library_duplicates(
    s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)],
    kind: str = Query(default="exact", pattern="^(exact|probable)$"),
    offset: int = Query(default=0, ge=0), limit: int = Query(default=30, ge=1, le=100),
) -> dict:
    """Posibles duplicados (solo lectura). ``exact``: mismo MD5; ``probable``: mismo título y
    artista normalizados con duración parecida."""
    groups, total, counts = find_duplicates(s, account.id, kind, offset, limit)
    folders = {f.id: f.name for f in s.scalars(select(MusicFolder).where(MusicFolder.account_id == account.id))}
    items = [{"id": g.id, "kind": g.kind, "reason": g.reason, "tracks": [
        DuplicateTrackOut.model_validate(t).model_copy(update={**_extra(t), "folder_name": folders.get(t.folder_id or "", "")}) for t in tracks]} for g, tracks in groups]
    return {"items": items, "total": total, "offset": offset, "limit": limit, "counts": counts}


class DismissIn(BaseModel):
    track_ids: list[str]


@router.post("/library/duplicates/dismiss", status_code=204)
def library_duplicates_dismiss(body: DismissIn, s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> Response:
    """Marca un grupo como «no es duplicado» (solo afecta a esta vista; no toca archivos)."""
    ids = sorted(set(body.track_ids))
    if len(ids) < 2 or len(ids) > 50:
        raise HTTPException(422, "Un grupo tiene entre 2 y 50 canciones.")
    owned = set(s.scalars(select(Track.id).where(Track.id.in_(ids), Track.account_id == account.id)))
    if owned != set(ids):
        raise HTTPException(404, "Canción no encontrada")
    dismiss(s, account.id, ids)
    s.commit()
    return Response(status_code=204)


@router.delete("/library/duplicates/dismissed", status_code=204)
def library_duplicates_restore(s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> Response:
    """Vuelve a mostrar todos los grupos descartados."""
    restore_all(s, account.id)
    s.commit()
    return Response(status_code=204)
