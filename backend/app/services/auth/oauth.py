"""OAuth 2.0 Authorization Code + PKCE (S256) para clientes web y de escritorio.

- ``state`` aleatorio (256 bits), de un solo uso, caduca en 10 min y se ata a una cookie
  HttpOnly del navegador que inició el flujo (doble verificación CSRF).
- ``code_verifier`` solo en memoria del backend. Clientes públicos (escritorio sin
  secreto) canjean el código únicamente con PKCE.
- La identidad de la cuenta se obtiene del propio Google (``about.get`` →
  ``permissionId``) con el token recién emitido: nunca de un dato enviado por React.
- Modo ``pick``: abre Google Picker (``trigger_onepick``) y exige que la cuenta que
  responde sea la de la sesión actual.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import threading
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from urllib.parse import urlencode

import httpx

from app.core.config import DRIVE_FILE
from app.services.auth.clients import OAuthClient
from app.services.drive.errors import DriveAuthError, DriveNotConfigured, DriveUnavailable
from app.services.drive.tokens import TokenSet, TokenStore

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
ABOUT_URL = "https://www.googleapis.com/drive/v3/about"
STATE_TTL = 600
MAX_PENDING = 50


class OAuthError(Exception):
    pass


@dataclass
class PendingAuth:
    verifier: str
    cookie: str
    created: float
    profile: str
    mode: str  # login | pick | switch
    expected_account_id: str | None


@dataclass
class OAuthResult:
    tokens: TokenSet
    permission_id: str
    email: str | None
    display_name: str | None
    client: OAuthClient
    mode: str
    expected_account_id: str | None
    picked_ids: list[str] = field(default_factory=list)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


class OAuthService:
    def __init__(self, clients: dict[str, OAuthClient], store: TokenStore, http: httpx.Client) -> None:
        self.clients = clients
        self.store = store
        self.http = http
        self._pending: dict[str, PendingAuth] = {}
        self._lock = threading.Lock()
        self._refresh_lock = threading.Lock()

    def client(self, profile: str) -> OAuthClient:
        c = self.clients.get(profile)
        if c is None:
            raise DriveNotConfigured(f"El perfil OAuth «{profile}» no está disponible.")
        return c

    # --- flujo de autorización ---
    def begin(self, profile: str, mode: str = "login", expected_account_id: str | None = None, scope: str | None = None) -> tuple[str, str, str]:
        """Devuelve (url_autorización, state, valor_cookie)."""
        client = self.client(profile)
        if mode == "pick" and not client.uses_picker:
            raise OAuthError("Este perfil usa acceso completo; el Picker no aplica.")
        verifier = _b64(secrets.token_bytes(48))
        challenge = _b64(hashlib.sha256(verifier.encode()).digest())
        state = secrets.token_urlsafe(32)
        cookie = secrets.token_urlsafe(32)
        now = time.time()
        with self._lock:
            self._pending = {k: v for k, v in self._pending.items() if now - v.created < STATE_TTL}
            if len(self._pending) >= MAX_PENDING:  # evita crecer sin límite
                oldest = min(self._pending, key=lambda k: self._pending[k].created)
                self._pending.pop(oldest)
            self._pending[state] = PendingAuth(verifier, cookie, now, profile, mode, expected_account_id)
        scopes = list(client.scopes)
        if mode == "edit":
            if scope not in (None, "file"):
                raise OAuthError("La edición solo permite autorizar archivos individuales (drive.file).")
            target_scope = DRIVE_FILE
            if target_scope not in scopes:
                scopes.append(target_scope)
        params = {
            "client_id": client.client_id,
            "redirect_uri": client.redirect_uri,
            "response_type": "code",
            "scope": " ".join(scopes),
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "access_type": "offline",
            "include_granted_scopes": "true" if mode == "edit" else "false",
        }
        if mode == "edit":
            params["prompt"] = "consent"
        elif client.uses_picker:
            # Google Picker para apps instaladas: solo drive.file, consentimiento obligatorio.
            params |= {"prompt": "consent", "trigger_onepick": "true", "allow_multiple": "true", "allow_folder_selection": "true"}
        else:
            params["prompt"] = "consent select_account" if mode == "switch" else "consent"
        return f"{AUTH_URL}?{urlencode(params)}", state, cookie

    def complete(self, state: str | None, code: str | None, cookie: str | None, picked: str | None = None) -> OAuthResult:
        if not state or not code:
            raise OAuthError("Respuesta de autorización incompleta.")
        with self._lock:
            pending = self._pending.pop(state, None)  # un solo uso
        if pending is None or time.time() - pending.created > STATE_TTL:
            raise OAuthError("state inválido o caducado.")
        if not cookie or not hmac.compare_digest(pending.cookie, cookie):
            raise OAuthError("El navegador que completa la autorización no es el que la inició.")
        client = self.client(pending.profile)
        data = self._token_request(client, {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": client.redirect_uri,
            "code_verifier": pending.verifier,
        })
        granted = set(data.get("scope", "").split())
        if pending.mode == "edit":
            if not (DRIVE_FILE in granted or "https://www.googleapis.com/auth/drive" in granted):
                raise OAuthError("No se concedió el permiso de Google Drive (drive.file o drive) para editar.")
        elif not set(client.scopes) <= granted:
            raise OAuthError("No se concedió el permiso de Google Drive solicitado.")
        tokens = TokenSet(
            access_token=data["access_token"],
            refresh_token=data.get("refresh_token"),
            expires_at=time.time() + int(data.get("expires_in", 3600)) - 60,
            scope=data.get("scope", ""),
            connected_utc=datetime.now(UTC).isoformat(),
            client_profile=client.profile,
        )
        who = self._about(tokens.access_token)
        if not who.get("permissionId"):
            raise OAuthError("Google no devolvió la identidad de la cuenta.")
        tokens.email = who.get("emailAddress")
        picked_ids = [p for p in (picked or "").split(",") if p][:500]
        return OAuthResult(tokens, who["permissionId"], who.get("emailAddress"), who.get("displayName"), client,
                           pending.mode, pending.expected_account_id, picked_ids)

    # --- tokens por cuenta ---
    def access_token(self, account_id: str, force_refresh: bool = False) -> str:
        tokens = self.store.load(account_id)
        if tokens is None:
            raise DriveAuthError("Google Drive no está conectado para esta cuenta.")
        if not force_refresh and time.time() < tokens.expires_at:
            return tokens.access_token
        with self._refresh_lock:
            tokens = self.store.load(account_id)
            if tokens is None:
                raise DriveAuthError("Google Drive no está conectado para esta cuenta.")
            if not force_refresh and time.time() < tokens.expires_at:
                return tokens.access_token
            if not tokens.refresh_token:
                raise DriveAuthError("No hay refresh token; vuelve a conectar Google Drive.")
            try:
                client = self.client(tokens.client_profile)
            except DriveNotConfigured as exc:
                raise DriveAuthError("El cliente OAuth con el que se conectó esta cuenta ya no está configurado.") from exc
            try:
                data = self._token_request(client, {"grant_type": "refresh_token", "refresh_token": tokens.refresh_token})
            except OAuthError as exc:
                # invalid_grant: revocado o caducado (apps en Testing: 7 días).
                raise DriveAuthError(f"La autorización caducó o fue revocada: {exc}") from exc
            tokens.access_token = data["access_token"]
            tokens.expires_at = time.time() + int(data.get("expires_in", 3600)) - 60
            if data.get("refresh_token"):
                tokens.refresh_token = data["refresh_token"]
            self.store.save(account_id, tokens)
            return tokens.access_token

    def revoke(self, account_id: str) -> bool:
        """Revoca en Google (mejor esfuerzo) y borra los tokens locales siempre."""
        tokens = self.store.load(account_id)
        revoked = False
        if tokens is not None:
            try:
                r = self.http.post(REVOKE_URL, data={"token": tokens.refresh_token or tokens.access_token}, timeout=15)
                revoked = r.status_code == 200
            except httpx.HTTPError:
                revoked = False
        self.store.clear(account_id)
        return revoked

    def _token_request(self, client: OAuthClient, extra: dict[str, str]) -> dict:
        body = {"client_id": client.client_id, **extra}
        if client.client_secret:
            body["client_secret"] = client.client_secret
        try:
            r = self.http.post(TOKEN_URL, data=body, timeout=20)
        except httpx.HTTPError as exc:
            raise DriveUnavailable(f"No se pudo contactar con Google: {type(exc).__name__}") from exc
        if r.status_code >= 500:
            raise DriveUnavailable(f"Google respondió {r.status_code}", r.status_code)
        if r.status_code != 200:
            try:
                err = r.json().get("error", "error")
            except ValueError:
                err = "error"
            raise OAuthError(str(err))  # nunca el cuerpo completo
        return r.json()

    def _about(self, access_token: str) -> dict:
        try:
            r = self.http.get(ABOUT_URL, params={"fields": "user(permissionId,emailAddress,displayName)"},
                              headers={"Authorization": f"Bearer {access_token}"}, timeout=15)
        except httpx.HTTPError as exc:
            raise DriveUnavailable(f"No se pudo contactar con Google: {type(exc).__name__}") from exc
        if r.status_code != 200:
            raise OAuthError(f"No se pudo leer la identidad de la cuenta ({r.status_code}).")
        return r.json().get("user", {})
