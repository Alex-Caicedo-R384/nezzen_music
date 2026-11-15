"""Enriquecimiento de metadatos bajo demanda y portadas."""
from __future__ import annotations

import hashlib
import threading

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import current_account, db
from app.services.metadata.reader import read_metadata
from app.models import Account, Track
from app.services.enrichment import EnrichAlreadyRunning, EnrichJob

router = APIRouter(tags=["enrichment"])


class AlbumRef(BaseModel):
    album: str = Field(min_length=1, max_length=300)
    album_artist: str | None = Field(default=None, max_length=300)


class EnrichIn(BaseModel):
    track_ids: list[str] | None = Field(default=None, max_length=1000)
    album: AlbumRef | None = None
    # Carpeta de Drive (ID del padre): agrupa canciones aún sin etiquetas de álbum
    folder_parent_id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{1,200}$")
    force: bool = False
    allow_large: bool = False  # autoriza descargas completas (con tope) de los archivos que lo necesiten

    @model_validator(mode="after")
    def one_scope(self) -> EnrichIn:
        if sum(x is not None for x in (self.track_ids, self.album, self.folder_parent_id)) != 1:
            raise ValueError("Indica exactamente uno: track_ids, album o folder_parent_id")
        return self


class NeedsAuthOut(BaseModel):
    id: str
    title: str
    size_bytes: int
    reason: str


class EnrichErrorOut(BaseModel):
    id: str
    title: str
    error: str


class EnrichJobOut(BaseModel):
    id: str
    status: str
    total: int
    done: int
    enriched: int
    skipped: int
    failed: int
    bytes_read: int
    current: str | None
    needs_authorization: list[NeedsAuthOut]
    errors: list[EnrichErrorOut]
    updated_ids: list[str]
    message: str | None
    allow_large: bool


def _out(job: EnrichJob) -> EnrichJobOut:
    with job._lock:
        return EnrichJobOut(
            id=job.id, status=job.status, total=job.total, done=job.done, enriched=job.enriched, skipped=job.skipped,
            failed=job.failed, bytes_read=job.bytes_read, current=job.current, needs_authorization=list(job.needs_authorization),
            errors=list(job.errors), updated_ids=job.updated_ids[-500:], message=job.message, allow_large=job.allow_large,
        )


@router.post("/enrichment", response_model=EnrichJobOut, status_code=status.HTTP_202_ACCEPTED)
def start(body: EnrichIn, request: Request, s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> EnrichJobOut:
    st = request.app.state
    if st.token_store.load(account.id) is None:
        raise HTTPException(409, {"code": "drive_auth_required", "message": "Conecta Google Drive antes de obtener información."})
    q = select(Track.id).where(Track.account_id == account.id, Track.availability == "available")
    if body.track_ids is not None:
        q = q.where(Track.id.in_(body.track_ids))
    elif body.album is not None:
        q = q.where(Track.album == body.album.album)
        if body.album.album_artist:
            q = q.where(Track.album_artist == body.album.album_artist)
    else:
        q = q.where(Track.parent_external_id == body.folder_parent_id)
    limit = st.enrichment.limits.max_tracks_per_job
    ids = list(s.scalars(q.order_by(Track.track_number, Track.filename).limit(limit + 1)))
    if not ids:
        raise HTTPException(404, "No hay canciones disponibles que coincidan.")
    if len(ids) > limit:
        raise HTTPException(422, f"Demasiadas canciones para un solo lote (máximo {limit}).")
    try:
        job = st.enrichment.start(account.id, ids, force=body.force, allow_large=body.allow_large)
    except EnrichAlreadyRunning as exc:
        raise HTTPException(409, "Ya hay un enriquecimiento en curso.") from exc
    return _out(job)


@router.get("/enrichment/current", response_model=EnrichJobOut | None)
def current(request: Request, account: Annotated[Account, Depends(current_account)]) -> EnrichJobOut | None:
    job = request.app.state.enrichment.current_for(account.id)
    return _out(job) if job else None


@router.post("/enrichment/current/cancel", response_model=EnrichJobOut)
def cancel(request: Request, account: Annotated[Account, Depends(current_account)]) -> EnrichJobOut:
    job = request.app.state.enrichment.cancel(account.id)
    if job is None:
        raise HTTPException(404, "No hay enriquecimiento.")
    return _out(job)


_xl_pending: set[str] = set()
_xl_lock = threading.Lock()


def _regenerate_xl(app, account_id: str, file_id: str, size: int, filename: str, digest: str) -> None:  # noqa: ANN001
    with _xl_lock:
        if digest in _xl_pending or size <= 0:
            return
        _xl_pending.add(digest)

    def work() -> None:
        try:
            client = app.state.client_factory(threading.Event(), account_id)
            r = read_metadata(lambda a, b: client.read_range(file_id, a, b), size, max_bytes=24 * 1024 * 1024, filename=filename)
            if r.artwork and hashlib.sha256(r.artwork).hexdigest() == digest:
                app.state.artwork.store(account_id, r.artwork)
        except Exception:  # noqa: BLE001 — se reintentará en la próxima petición
            pass
        finally:
            with _xl_lock:
                _xl_pending.discard(digest)

    threading.Thread(target=work, daemon=True, name="artwork-xl").start()


@router.get("/tracks/{track_id}/artwork")
def artwork(
    track_id: str,
    request: Request,
    s: Annotated[Session, Depends(db)],
    account: Annotated[Account, Depends(current_account)],
    size: str = Query(default="thumb", pattern="^(thumb|large|xl)$"),
) -> FileResponse:
    """Portada en caché (WebP). La URL incluye ``v=<hash>`` en el cliente: inmutable.

    ``xl`` (alta resolución) no existe para portadas leídas antes de añadirla: se sirve la
    grande sin caché permanente y se regenera en segundo plano releyendo SOLO la portada
    incrustada por rangos (sin tocar etiquetas ni la base de datos)."""
    t = s.get(Track, track_id)
    if t is None or t.account_id != account.id or not t.artwork_hash:
        raise HTTPException(404, "Sin portada")
    cache = request.app.state.artwork
    path = cache.path(account.id, t.artwork_hash, size)
    if size == "xl" and not path.is_file():
        _regenerate_xl(request.app, account.id, t.external_id, t.size_bytes or 0, t.filename, t.artwork_hash)
        large = cache.path(account.id, t.artwork_hash, "large")
        if large.is_file():
            return FileResponse(large, media_type="image/webp", headers={"Cache-Control": "no-store"})
    if not path.is_file():
        raise HTTPException(404, "Portada no disponible en caché; vuelve a obtener la información de la canción.")
    return FileResponse(path, media_type="image/webp",
                        headers={"Cache-Control": "private, max-age=31536000, immutable", "ETag": f'"{t.artwork_hash[:32]}-{size}"'})


# --- cola automática ---------------------------------------------------------
class AutoStatusOut(BaseModel):
    enabled: bool
    background: bool
    complete: bool
    auto_full: dict
    available: bool
    state: str  # idle | running | paused | backoff | disabled
    pause_reason: str | None
    message: str | None
    backoff_seconds: int
    queued: dict[str, int]
    active: list[str]
    counts: dict[str, int]
    needs_authorization_bytes: int
    session: dict[str, int]
    cursor: int
    updated_ids: list[str]
    reset: bool


class PrioritizeIn(BaseModel):
    track_ids: list[str] = Field(max_length=400)
    level: str = Field(default="high", pattern="^(high|medium)$")
    visible: bool = False  # conjunto visible actual: las anteriores bajan a prioridad baja


class AutoSettingsIn(BaseModel):
    enabled: bool | None = None
    background: bool | None = None
    auto_full: bool | None = None  # descargas completas automáticas (desactivadas por defecto)
    auto_full_max_mb: int | None = Field(default=None, ge=1, le=300)
    auto_full_session_mb: int | None = Field(default=None, ge=1, le=10_000)


def _auto(request: Request):  # noqa: ANN202
    return request.app.state.auto_enrich


def _connected(request: Request, account: Account) -> bool:
    return request.app.state.token_store.load(account.id) is not None


@router.get("/enrichment/auto", response_model=AutoStatusOut)
def auto_status(request: Request, account: Annotated[Account, Depends(current_account)],
                since: int = Query(default=0, ge=0)) -> dict:
    """Estado de la cola y canciones actualizadas desde ``since`` (cursor). La primera
    consulta tras arrancar el backend encola las pendientes guardadas."""
    if _connected(request, account):
        _auto(request).ensure_seeded(account.id)
    return _auto(request).status(account.id, since)


@router.post("/enrichment/auto/prioritize")
def auto_prioritize(body: PrioritizeIn, request: Request, account: Annotated[Account, Depends(current_account)]) -> dict:
    if not _connected(request, account):
        return {"queued": 0}
    return {"queued": _auto(request).prioritize(account.id, body.track_ids, body.level, body.visible)}


class EstimateOut(BaseModel):
    pending: int
    sample: int
    avg_bytes_per_track: int | None
    estimated_bytes: int | None


class CompleteIn(BaseModel):
    confirm: bool = False


@router.get("/enrichment/auto/estimate", response_model=EstimateOut)
def auto_estimate(request: Request, account: Annotated[Account, Depends(current_account)]) -> dict:
    return _auto(request).estimate(account.id)


@router.post("/enrichment/auto/complete", response_model=AutoStatusOut)
def auto_complete(body: CompleteIn, request: Request, account: Annotated[Account, Depends(current_account)]) -> dict:
    """«Completar metadatos de toda mi biblioteca»: exige ``confirm=true`` (acción explícita)."""
    if not body.confirm:
        raise HTTPException(400, "Confirmación requerida.")
    if not _connected(request, account):
        raise HTTPException(409, {"code": "drive_auth_required", "message": "Conecta Google Drive primero."})
    _auto(request).start_complete(account.id)
    return _auto(request).status(account.id)


@router.post("/enrichment/auto/{action}", response_model=AutoStatusOut)
def auto_action(action: str, request: Request, account: Annotated[Account, Depends(current_account)]) -> dict:
    fn = {"pause": _auto(request).pause, "resume": _auto(request).resume, "cancel": _auto(request).cancel}.get(action)
    if fn is None:
        raise HTTPException(404, "Acción desconocida.")
    fn(account.id)
    return _auto(request).status(account.id)


@router.put("/enrichment/auto/settings", response_model=AutoStatusOut)
def auto_settings(body: AutoSettingsIn, request: Request, account: Annotated[Account, Depends(current_account)]) -> dict:
    _auto(request).configure(account.id, body.enabled, body.background, body.auto_full, body.auto_full_max_mb, body.auto_full_session_mb)
    return _auto(request).status(account.id)


class NeedsAuthListOut(BaseModel):
    items: list[NeedsAuthOut]
    total: int
    total_bytes: int
    max_full_download: int


@router.get("/enrichment/needs-authorization", response_model=NeedsAuthListOut)
def needs_authorization(request: Request, s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)],
                        limit: int = Query(default=200, ge=1, le=1000)) -> NeedsAuthListOut:
    """Canciones que solo pueden leerse descargándolas completas (pendientes de tu permiso)."""
    rows = list(s.scalars(select(Track).where(Track.account_id == account.id, Track.enrichment_state == "needs_authorization")
                          .order_by(Track.size_bytes)))
    items = [NeedsAuthOut(id=t.id, title=t.title, size_bytes=t.size_bytes or 0, reason=t.metadata_error or "") for t in rows[:limit]]
    return NeedsAuthListOut(items=items, total=len(rows), total_bytes=sum(t.size_bytes or 0 for t in rows),
                            max_full_download=request.app.state.enrichment.limits.max_full_download)
