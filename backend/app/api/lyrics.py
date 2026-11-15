"""Contrato E2: leer caché y resolver/importar letras de una canción de la cuenta."""
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request

from app.api.deps import current_account, drive_client
from app.models import Account
from app.schemas.lyrics import LyricsIn, LyricsOffsetIn, LyricsOut
from app.services.auth.accounts import SESSION_COOKIE
from app.services.drive.client import DriveClient
from app.services.lyrics.parser import LyricsError
from app.services.lyrics.service import LyricsAccessError

router = APIRouter(prefix="/tracks/{track_id}/lyrics", tags=["lyrics"])


def _call(fn, *args):  # noqa: ANN001, ANN002, ANN202
    try:
        return fn(*args)
    except LyricsAccessError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc
    except LyricsError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("", response_model=LyricsOut, response_model_exclude_unset=True)
def read(track_id: str, request: Request, account: Annotated[Account, Depends(current_account)]) -> dict:
    return _call(request.app.state.lyrics.read, account.id, track_id)


@router.post("/refresh", response_model=LyricsOut, response_model_exclude_unset=True)
def refresh(track_id: str, request: Request, account: Annotated[Account, Depends(current_account)],
            remote: Annotated[DriveClient, Depends(drive_client)]) -> dict:
    return _call(request.app.state.lyrics.refresh, account.id, track_id, request.cookies.get(SESSION_COOKIE), remote)


@router.put("", response_model=LyricsOut, response_model_exclude_unset=True)
def write(track_id: str, body: LyricsIn, request: Request, account: Annotated[Account, Depends(current_account)]) -> dict:
    return _call(request.app.state.lyrics.save_manual, account.id, track_id, request.cookies.get(SESSION_COOKIE), body.content, body.format)


@router.patch("", response_model=LyricsOut, response_model_exclude_unset=True)
def offset(track_id: str, body: LyricsOffsetIn, request: Request, account: Annotated[Account, Depends(current_account)]) -> dict:
    return _call(request.app.state.lyrics.offset, account.id, track_id, request.cookies.get(SESSION_COOKIE), body.offset_ms)


@router.delete("", response_model=LyricsOut, response_model_exclude_unset=True)
def reset(track_id: str, request: Request, account: Annotated[Account, Depends(current_account)]) -> dict:
    return _call(request.app.state.lyrics.reset, account.id, track_id, request.cookies.get(SESSION_COOKIE))
