"""Inicio de sesión con Google, sesiones y cuentas."""
from __future__ import annotations

import threading
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import current_account, db, optional_account
from app.api.errors import drive_http_error
from app.models import Account, MusicFolder
from app.schemas.auth import AccountOut, ProviderOut, ProvidersOut, SessionOut
from app.services.auth.accounts import (
    SESSION_COOKIE,
    claim_legacy,
    create_session,
    delete_account_data,
    end_account_sessions,
    end_session,
    upsert_account,
)
from app.services.auth.oauth import OAuthError, OAuthResult
from app.services.drive.errors import DriveError
from app.services.scanner.drive_sync import SOURCE
from app.services.scanner.formats import audio_extension
from app.services.scanner.manager import ScanAlreadyRunning

router = APIRouter(prefix="/auth", tags=["auth"])
STATE_COOKIE = "nezzen_oauth"
STATE_COOKIE_PATH = "/api/auth"

MODE_INFO = {
    "full": {
        "scope": "drive.readonly",
        "summary": "Ver y descargar tus archivos de Google Drive (solo lectura).",
        "details": "Nezzen recorre las carpetas que elijas, detecta canciones nuevas y lee el audio para metadatos y reproducción. No puede modificar ni borrar nada.",
    },
    "picker": {
        "scope": "drive.file",
        "summary": "Acceder solo a los archivos y carpetas que elijas en Google Drive.",
        "details": "Eliges la música con el selector de Google. Nezzen no ve el resto de tu Drive. Los archivos añadidos después pueden requerir volver a elegirlos.",
    },
}


def _account_out(acc: Account, request: Request) -> AccountOut:
    return AccountOut(id=acc.id, email=acc.email, display_name=acc.display_name, client_profile=acc.client_profile,
                      access_mode=acc.access_mode, connected=request.app.state.token_store.load(acc.id) is not None)


@router.get("/providers", response_model=ProvidersOut)
def providers(request: Request) -> ProvidersOut:
    out = []
    for name, st in request.app.state.oauth_profiles.items():
        mode = st.client.access_mode if st.client else None
        out.append(ProviderOut(
            profile=name, available=st.available, reason=st.reason, access_mode=mode,
            client_type=st.client.client_type if st.client else None,
            verified=bool(st.client and st.client.verified),
            scope=MODE_INFO[mode]["scope"] if mode else None,
            permission_summary=MODE_INFO[mode]["summary"] if mode else None,
            permission_details=MODE_INFO[mode]["details"] if mode else None,
            privacy_url=st.client.privacy_url if st.client else None,
        ))
    default = next((p.profile for p in out if p.available), None)  # community primero
    return ProvidersOut(providers=out, default_profile=default, redirect_uri=request.app.state.settings.oauth_redirect_uri)


@router.get("/session", response_model=SessionOut)
def session(request: Request, account: Account | None = Depends(optional_account)) -> SessionOut:
    return SessionOut(authenticated=account is not None, account=_account_out(account, request) if account else None)


@router.get("/google/start")
def google_start(
    request: Request,
    profile: str | None = Query(default=None, pattern="^(community|developer)$"),
    mode: str = Query(default="login", pattern="^(login|switch|pick|edit)$"),
    scope: str | None = Query(default=None, pattern="^file$"),
    account: Account | None = Depends(optional_account),
) -> RedirectResponse:
    st = request.app.state
    if profile is None:
        profile = next((n for n, p in st.oauth_profiles.items() if p.available), None)
        if profile is None:
            raise HTTPException(503, {"code": "oauth_not_configured", "message": "No hay ningún cliente OAuth disponible."})
    expected = None
    if mode in ("pick", "edit"):
        if account is None:
            raise HTTPException(401, {"code": "auth_required", "message": "Inicia sesión antes de autorizar archivos." if mode == "edit" else "Inicia sesión antes de elegir archivos."})
        profile, expected = account.client_profile, account.id
    try:
        url, _state, cookie = st.oauth.begin(profile, mode, expected, scope=scope)
    except DriveError as exc:
        raise drive_http_error(exc) from exc
    except OAuthError as exc:
        raise HTTPException(400, {"code": "oauth_error", "message": str(exc)}) from exc
    resp = RedirectResponse(url, status_code=302)
    resp.set_cookie(STATE_COOKIE, cookie, max_age=600, httponly=True, samesite="lax", path=STATE_COOKIE_PATH)
    return resp


def _register_picked(request: Request, s: Session, acc: Account, ids: list[str]) -> list[str]:
    """Registra como raíces lo elegido en Google Picker (carpetas o archivos de audio)."""
    client = request.app.state.client_factory(threading.Event(), acc.id)
    existing = set(s.scalars(select(MusicFolder.external_id).where(MusicFolder.account_id == acc.id)))
    new_ids = []
    for fid in ids:
        if fid in existing:
            continue
        try:
            f = client.get_file(fid)
        except DriveError:
            continue  # sin acceso o no encontrado: se ignora (no se inventa nada)
        if f.trashed:
            continue
        if f.is_folder:
            kind = "folder"
        elif audio_extension(f.name, f.extension, f.mime_type):
            kind = "file"
        else:
            continue
        folder = MusicFolder(account_id=acc.id, source=SOURCE, kind=kind, external_id=f.id, name=f.name, path=f.name, status="available")
        s.add(folder)
        s.flush()
        new_ids.append(folder.id)
        existing.add(fid)
    return new_ids


def _finish(request: Request, s: Session, r: OAuthResult, current: Account | None) -> tuple[Account, str | None]:
    st = request.app.state
    if r.mode in ("pick", "edit") and (current is None or current.google_permission_id != r.permission_id or current.id != r.expected_account_id):
        raise OAuthError("Elegiste o autorizaste archivos con una cuenta distinta a la de la sesión activa.")
    acc = upsert_account(s, r)
    if r.mode == "edit" and current and current.granted_scope:
        merged_scopes = " ".join(sorted(set((current.granted_scope or "").split()) | set((r.tokens.scope or "").split())))
        acc.granted_scope = merged_scopes
        r.tokens.scope = merged_scopes
    st.token_store.save(acc.id, r.tokens)
    claim_legacy(s, acc, st.settings.legacy_token_path, st.token_store)
    raw = None
    if r.mode not in ("pick", "edit"):
        raw = create_session(s, acc.id, st.settings.session_days)
    new_roots = _register_picked(request, s, acc, r.picked_ids) if r.picked_ids else []
    s.commit()
    if new_roots:
        try:
            st.scan_manager.start(acc.id, "full", new_roots)
        except ScanAlreadyRunning:
            pass
    return acc, raw


def _set_session(resp: Response, raw: str, days: int) -> None:
    resp.set_cookie(SESSION_COOKIE, raw, max_age=days * 86400, httponly=True, samesite="lax", path="/")


@router.get("/google/callback")
def google_callback(
    request: Request,
    s: Session = Depends(db),
    code: str | None = Query(default=None, max_length=2048),
    state: str | None = Query(default=None, max_length=256),
    error: str | None = Query(default=None, max_length=256),
    picked_file_ids: str | None = Query(default=None, max_length=20000),
    current: Account | None = Depends(optional_account),
) -> RedirectResponse:
    front = request.app.state.settings.frontend_url.rstrip("/")
    raw = None
    if error:
        result = {"auth": "cancelled" if error == "access_denied" else "error", "reason": error[:64]}
    else:
        try:
            r = request.app.state.oauth.complete(state, code, request.cookies.get(STATE_COOKIE), picked_file_ids)
            _acc, raw = _finish(request, s, r, current)
            result = {"auth": "picked" if r.mode == "pick" else "edited" if r.mode == "edit" else "connected"}
        except OAuthError as exc:
            result = {"auth": "error", "reason": str(exc)[:120]}
        except DriveError as exc:
            result = {"auth": "error", "reason": type(exc).__name__}
    resp = RedirectResponse(f"{front}/?{urlencode(result)}", status_code=302)
    resp.delete_cookie(STATE_COOKIE, path=STATE_COOKIE_PATH)
    if raw:
        _set_session(resp, raw, request.app.state.settings.session_days)
    return resp


class CompleteIn(BaseModel):
    code: str | None = Field(default=None, max_length=2048)
    state: str | None = Field(default=None, max_length=256)
    error: str | None = Field(default=None, max_length=256)
    picked_file_ids: str | None = Field(default=None, max_length=20000)


@router.post("/google/complete", response_model=SessionOut)
def google_complete(body: CompleteIn, request: Request, response: Response, s: Session = Depends(db),
                    current: Account | None = Depends(optional_account)) -> SessionOut:
    """Variante para redirecciones a la raíz (``http://127.0.0.1:5173/``): React reenvía
    ``code``/``state`` (nunca tokens); el canje sigue protegido por PKCE + cookie."""
    response.delete_cookie(STATE_COOKIE, path=STATE_COOKIE_PATH)
    if body.error:
        raise HTTPException(400, {"code": "oauth_cancelled" if body.error == "access_denied" else "oauth_error", "message": body.error[:64]})
    try:
        r = request.app.state.oauth.complete(body.state, body.code, request.cookies.get(STATE_COOKIE), body.picked_file_ids)
        acc, raw = _finish(request, s, r, current)
    except OAuthError as exc:
        raise HTTPException(400, {"code": "oauth_error", "message": str(exc)[:120]}) from exc
    except DriveError as exc:
        raise drive_http_error(exc) from exc
    if raw:
        _set_session(response, raw, request.app.state.settings.session_days)
    return SessionOut(authenticated=True, account=_account_out(acc, request))


@router.post("/logout")
def logout(request: Request, response: Response, s: Session = Depends(db)) -> dict:
    """Cierra la sesión de este navegador. Conserva tokens y biblioteca."""
    acc = optional_account(request, s)
    end_session(s, request.cookies.get(SESSION_COOKIE))
    s.commit()
    if acc is not None:
        request.app.state.auto_enrich.drop(acc.id)  # sin sesión no se sigue leyendo de Drive
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"logged_out": True}


@router.post("/disconnect")
def disconnect(request: Request, response: Response, s: Session = Depends(db), account: Account = Depends(current_account)) -> dict:
    """Revoca la autorización en Google, borra los tokens y cierra todas las sesiones de
    la cuenta. La biblioteca local se conserva (puede borrarse con DELETE /api/auth/account)."""
    st = request.app.state
    if st.scan_manager.current_for(account.id) and st.scan_manager.running:
        raise HTTPException(409, "Hay una sincronización en curso; cancélala primero.")
    st.auto_enrich.drop(account.id)
    revoked = st.oauth.revoke(account.id)
    account.connected = False
    end_account_sessions(s, account.id)
    s.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"disconnected": True, "revoked_remotely": revoked}


@router.delete("/account")
def delete_account(request: Request, response: Response, confirm: bool = Query(default=False),
                   s: Session = Depends(db), account: Account = Depends(current_account)) -> dict:
    """Elimina todos los datos locales de la cuenta (biblioteca, preferencias, sesiones,
    tokens) y revoca el acceso. No toca nada en Google Drive. Requiere confirm=true."""
    if not confirm:
        raise HTTPException(400, "Confirmación requerida: añade confirm=true.")
    st = request.app.state
    if (st.scan_manager.current_for(account.id) and st.scan_manager.running) or (st.enrichment.current_for(account.id) and st.enrichment.running):
        raise HTTPException(409, "Hay una tarea en curso; cancélala primero.")
    st.auto_enrich.drop(account.id)
    revoked = st.oauth.revoke(account.id)
    removed = delete_account_data(s, account, st.token_store)
    st.artwork.drop_account(account.id)
    s.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"deleted": True, "revoked_remotely": revoked, **removed}
