from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import current_account, db
from app.models import Account, MusicFolder, Scan
from app.schemas.library import ScanJobOut, ScanOut, ScanStartIn
from app.services.scanner.drive_sync import SOURCE
from app.services.scanner.job import ScanJob
from app.services.scanner.manager import ScanAlreadyRunning

router = APIRouter(prefix="/scans", tags=["scans"])


def _job_out(job: ScanJob) -> ScanJobOut:
    p = job.progress
    return ScanJobOut(
        id=job.id, mode=job.mode, status=job.status, phase=p.phase, folder_ids=job.folder_ids, folders_done=job.folders_done,
        current_folder_id=p.folder_id, current_dir=p.current_dir, dirs_seen=p.dirs_seen, files_seen=p.files_seen,
        files_added=p.files_added, files_updated=p.files_updated, files_unchanged=p.files_unchanged,
        files_missing=p.files_missing, api_calls=p.api_calls, errors_count=p.errors_count, errors=p.errors[:50],
        started_utc=job.started_utc, finished_utc=job.finished_utc, message=job.message,
    )


@router.post("", response_model=ScanJobOut, status_code=status.HTTP_202_ACCEPTED)
def start_scan(body: ScanStartIn, request: Request, s: Session = Depends(db), account: Account = Depends(current_account)) -> ScanJobOut:
    st = request.app.state
    if st.token_store.load(account.id) is None:
        raise HTTPException(409, {"code": "drive_auth_required", "message": "Conecta Google Drive antes de sincronizar."})
    q = select(MusicFolder.id).where(MusicFolder.source == SOURCE, MusicFolder.enabled, MusicFolder.account_id == account.id)
    if body.folder_id:
        f = s.get(MusicFolder, body.folder_id)
        if f is None or f.source != SOURCE or f.account_id != account.id:
            raise HTTPException(404, "Carpeta no encontrada")
        ids = [f.id]
    else:
        ids = list(s.scalars(q))
    if not ids:
        raise HTTPException(409, "No hay carpetas habilitadas para sincronizar.")
    mode = "full" if body.folder_id else body.mode
    try:
        job = st.scan_manager.start(account.id, mode, ids)
    except ScanAlreadyRunning as exc:
        raise HTTPException(409, "Ya hay una sincronización en curso.") from exc
    return _job_out(job)


@router.get("/current", response_model=ScanJobOut | None)
def current(request: Request, account: Account = Depends(current_account)) -> ScanJobOut | None:
    job = request.app.state.scan_manager.current_for(account.id)
    return _job_out(job) if job else None


@router.post("/current/cancel", response_model=ScanJobOut)
def cancel(request: Request, account: Account = Depends(current_account)) -> ScanJobOut:
    job = request.app.state.scan_manager.cancel(account.id)
    if job is None:
        raise HTTPException(404, "No hay sincronización.")
    return _job_out(job)


@router.get("", response_model=list[ScanOut])
def history(limit: int = Query(default=20, ge=1, le=200), s: Session = Depends(db), account: Account = Depends(current_account)) -> list[Scan]:
    return list(s.scalars(select(Scan).where(Scan.account_id == account.id).order_by(Scan.started_utc.desc()).limit(limit)))
