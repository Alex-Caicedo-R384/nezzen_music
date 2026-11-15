from __future__ import annotations

import threading
from collections.abc import Iterator

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.models import Account
from app.services.auth.accounts import SESSION_COOKIE, resolve_session
from app.services.drive.client import DriveClient


def db(request: Request) -> Iterator[Session]:
    with request.app.state.session_factory() as s:
        yield s


def optional_account(request: Request, s: Session = Depends(db)) -> Account | None:
    acc = resolve_session(s, request.cookies.get(SESSION_COOKIE))
    if acc is not None and not scope_satisfied(request, acc):
        return None  # el permiso configurado cambió (p. ej. drive.file → drive.readonly): pedir nueva autorización
    return acc


def scope_satisfied(request: Request, acc: Account) -> bool:
    status = request.app.state.oauth_profiles.get(acc.client_profile)
    if status is None or status.client is None:
        return True
    return set(status.client.scopes) <= set((acc.granted_scope or "").split())


def current_account(account: Account | None = Depends(optional_account)) -> Account:
    """La identidad sale SIEMPRE de la cookie de sesión validada en el backend."""
    if account is None:
        raise HTTPException(401, {"code": "auth_required", "message": "Inicia sesión con Google."})
    return account


def drive_client(request: Request, account: Account = Depends(current_account)) -> DriveClient:
    return request.app.state.client_factory(threading.Event(), account.id)
