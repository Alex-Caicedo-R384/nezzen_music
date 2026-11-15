"""Carpetas raíz de la biblioteca (IDs de Drive persistidos en SQLite)."""
from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.api.deps import current_account, db, drive_client
from app.api.errors import drive_http_error
from app.models import Account, DriveFolderNode, MusicFolder, Scan, Track
from app.schemas.library import FolderIn, FolderOut, FolderPatch
from app.services.drive.client import DriveClient
from app.services.drive.errors import DriveError
from app.services.library.queries import folder_counts
from app.services.scanner.drive_sync import SOURCE, confirm_missing
from app.services.scanner.manager import ScanAlreadyRunning

router = APIRouter(prefix="/folders", tags=["folders"])


def _out(f: MusicFolder, counts: dict[str, tuple[int, int]]) -> FolderOut:
    c, m = counts.get(f.id, (0, 0))
    return FolderOut.model_validate(f).model_copy(update={"track_count": c, "missing_count": m})


def _get(s: Session, account: Account, folder_id: str) -> MusicFolder:
    f = s.get(MusicFolder, folder_id)
    if f is None or f.account_id != account.id:  # otra cuenta → 404, sin revelar existencia
        raise HTTPException(404, "Carpeta no encontrada")
    return f


@router.get("", response_model=list[FolderOut])
def list_folders(s: Session = Depends(db), account: Account = Depends(current_account)) -> list[FolderOut]:
    counts = folder_counts(s, account.id)
    return [_out(f, counts) for f in s.scalars(select(MusicFolder).where(MusicFolder.account_id == account.id).order_by(MusicFolder.name))]


def _ancestors(client: DriveClient, file_id: str, limit: int = 30) -> list[tuple[str, str]]:
    """[(id, nombre)] desde la carpeta hasta la raíz de Drive."""
    chain, cur = [], file_id
    for _ in range(limit):
        f = client.get_file(cur)
        chain.append((f.id, f.name))
        if not f.parents:
            break
        cur = f.parents[0]
    return chain


@router.post("", response_model=FolderOut, status_code=status.HTTP_201_CREATED)
def add_folder(body: FolderIn, request: Request, s: Session = Depends(db), account: Account = Depends(current_account),
               client: DriveClient = Depends(drive_client)) -> FolderOut:
    if account.access_mode != "full":
        raise HTTPException(409, {"code": "picker_mode", "message": "Con acceso por selección, usa Google Picker para elegir carpetas."})
    try:
        f = client.get_file(body.external_id)
        if not f.is_folder or f.trashed:
            raise HTTPException(422, "El elemento no es una carpeta disponible de Drive.")
        chain = _ancestors(client, f.id)
        existing = {x.external_id: x for x in s.scalars(select(MusicFolder).where(
            MusicFolder.source == SOURCE, MusicFolder.account_id == account.id, MusicFolder.kind == "folder"))}
        if f.id in existing:
            raise HTTPException(409, "La carpeta ya está registrada.")
        nested = next((existing[i] for i, _ in chain[1:] if i in existing), None)
        if nested is not None:
            raise HTTPException(409, f"Ya está incluida dentro de «{nested.name}».")
        if s.get(DriveFolderNode, (account.id, f.id)) is not None:
            raise HTTPException(409, "Ya está incluida dentro de otra carpeta registrada.")
        for other in existing.values():
            if any(i == f.id for i, _ in _ancestors(client, other.external_id)[1:]):
                raise HTTPException(409, f"Contiene la carpeta ya registrada «{other.name}».")
    except DriveError as exc:
        raise drive_http_error(exc) from exc
    path = "/".join(name for _, name in reversed(chain))
    folder = MusicFolder(account_id=account.id, source=SOURCE, external_id=f.id, name=f.name, path=path, status="available",
                         status_checked_utc=datetime.now(UTC))
    s.add(folder)
    s.commit()
    if body.sync_now:
        try:
            request.app.state.scan_manager.start(account.id, "full", [folder.id])
        except ScanAlreadyRunning:
            pass  # se sincronizará en la próxima actualización
    return _out(folder, {})


@router.patch("/{folder_id}", response_model=FolderOut)
def update_folder(folder_id: str, body: FolderPatch, s: Session = Depends(db), account: Account = Depends(current_account)) -> FolderOut:
    f = _get(s, account, folder_id)
    if body.name is not None:
        f.name = body.name.strip()
    if body.enabled is not None:
        f.enabled = body.enabled
    s.commit()
    return _out(f, folder_counts(s, account.id))


@router.delete("/{folder_id}")
def remove_folder(folder_id: str, request: Request, confirm: bool = Query(default=False), s: Session = Depends(db),
                  account: Account = Depends(current_account)) -> dict:
    """Quita la carpeta de la configuración y sus registros de la biblioteca local.
    Nunca toca archivos de Drive. Requiere ``confirm=true``."""
    if not confirm:
        raise HTTPException(400, "Confirmación requerida: añade confirm=true.")
    if request.app.state.scan_manager.running:
        raise HTTPException(409, "Hay una sincronización en curso; cancélala primero.")
    f = _get(s, account, folder_id)
    removed = s.execute(delete(Track).where(Track.account_id == account.id, Track.folder_id == folder_id)).rowcount
    s.execute(delete(DriveFolderNode).where(DriveFolderNode.account_id == account.id, DriveFolderNode.root_id == folder_id))
    s.query(Scan).filter(Scan.folder_id == folder_id).update({Scan.folder_id: None})
    s.delete(f)
    s.commit()
    return {"removed": True, "tracks_removed": removed}


@router.post("/{folder_id}/confirm-missing")
def confirm_missing_endpoint(
    folder_id: str, request: Request, confirm: bool = Query(default=False),
    s: Session = Depends(db), account: Account = Depends(current_account), client: DriveClient = Depends(drive_client),
) -> dict:
    """Operación destructiva explícita: revalida en Drive y marca ``deleted``."""
    if not confirm:
        raise HTTPException(400, "Confirmación requerida: añade confirm=true.")
    _get(s, account, folder_id)
    try:
        n = confirm_missing(request.app.state.session_factory, client, account.id, folder_id)
    except DriveError as exc:
        raise drive_http_error(exc) from exc
    return {"confirmed_deleted": n}
