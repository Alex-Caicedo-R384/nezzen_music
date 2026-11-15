"""Exploración de carpetas de Google Drive (solo modo de acceso completo)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import current_account, db, drive_client
from app.api.errors import drive_http_error
from app.models import Account, MusicFolder
from app.schemas.library import DRIVE_ID, DriveBrowseOut, DriveItemOut
from app.services.drive.client import DriveClient
from app.services.drive.errors import DriveError
from app.services.scanner.drive_sync import SOURCE
from app.services.scanner.formats import audio_extension

router = APIRouter(prefix="/drive", tags=["drive"])


@router.get("/folders", response_model=DriveBrowseOut)
def browse(
    parent: str = Query(default="root", pattern=DRIVE_ID),
    s: Session = Depends(db),
    account: Account = Depends(current_account),
    client: DriveClient = Depends(drive_client),
) -> DriveBrowseOut:
    """Lista subcarpetas de ``parent`` (``root`` = Mi unidad) y cuenta audio directo."""
    if account.access_mode != "full":
        raise HTTPException(409, {"code": "picker_mode", "message": "Con acceso por selección, usa Google Picker para elegir carpetas."})
    registered = set(s.scalars(select(MusicFolder.external_id).where(MusicFolder.source == SOURCE, MusicFolder.account_id == account.id)))
    items: list[DriveItemOut] = []
    audio = 0
    try:
        for f in client.list_children(parent):
            is_audio = audio_extension(f.name, f.extension, f.mime_type) is not None
            audio += is_audio
            if f.is_folder:
                items.append(DriveItemOut(id=f.id, name=f.name, is_folder=True, mime_type=f.mime_type, size=None,
                                          modified_utc=f.modified, is_audio=False, registered=f.id in registered))
            if len(items) >= 2000:
                break
    except DriveError as exc:
        raise drive_http_error(exc) from exc
    return DriveBrowseOut(folder_id=parent, items=items, audio_count=audio)
