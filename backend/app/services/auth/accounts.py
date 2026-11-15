"""Cuentas y sesiones.

Una sesión es una cookie HttpOnly con 256 bits aleatorios; en SQLite solo se guarda su
SHA-256. Todas las operaciones de biblioteca se resuelven a partir de la sesión: React
nunca envía (ni puede elegir) el identificador de cuenta.
"""
from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.models import Account, AppSetting, AuthSession, MusicFolder, Scan, Track, UserPreference, Lyrics
from app.services.auth.oauth import OAuthResult
from app.services.drive.tokens import TokenStore, read_legacy

SESSION_COOKIE = "nezzen_session"


def _hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def _now() -> datetime:
    return datetime.now(UTC)


def upsert_account(s: Session, r: OAuthResult) -> Account:
    acc = s.scalar(select(Account).where(Account.google_permission_id == r.permission_id))
    if acc is None:
        acc = Account(google_permission_id=r.permission_id, client_profile=r.client.profile, access_mode=r.client.access_mode)
        s.add(acc)
    elif acc.access_mode != r.client.access_mode:
        acc.changes_token = None  # cambian los archivos visibles: reiniciar la Changes API
    acc.email, acc.display_name = r.email, r.display_name
    acc.client_profile, acc.access_mode = r.client.profile, r.client.access_mode
    acc.granted_scope = r.tokens.scope
    acc.connected = True
    acc.last_login_utc = _now()
    s.flush()
    return acc


def create_session(s: Session, account_id: str, days: int) -> str:
    raw = secrets.token_urlsafe(32)
    now = _now()
    s.add(AuthSession(token_hash=_hash(raw), account_id=account_id, created_utc=now, expires_utc=now + timedelta(days=days), last_seen_utc=now))
    s.execute(delete(AuthSession).where(AuthSession.expires_utc < now))  # limpieza
    return raw


def resolve_session(s: Session, raw: str | None) -> Account | None:
    if not raw or len(raw) > 200:
        return None
    row = s.get(AuthSession, _hash(raw))
    if row is None:
        return None
    now = _now()
    if row.expires_utc <= now:
        s.delete(row)
        s.commit()
        return None
    acc = s.get(Account, row.account_id)
    if acc is None:
        return None
    if row.last_seen_utc is None or now - row.last_seen_utc > timedelta(minutes=5):
        row.last_seen_utc = now
        s.commit()
    return acc


def end_session(s: Session, raw: str | None) -> None:
    if raw:
        s.execute(delete(AuthSession).where(AuthSession.token_hash == _hash(raw)))


def end_account_sessions(s: Session, account_id: str) -> None:
    s.execute(delete(AuthSession).where(AuthSession.account_id == account_id))


def claim_legacy(s: Session, account: Account, legacy_token_path, store: TokenStore) -> int:  # noqa: ANN001
    """Ruta de actualización desde la Entrega B (sin cuentas): los datos heredados solo se
    asignan si el token heredado pertenece al mismo correo. Nunca a otra cuenta."""
    legacy = read_legacy(legacy_token_path)
    if legacy is None:
        return 0
    claimed = 0
    if legacy.email and account.email and legacy.email.lower() == account.email.lower():
        for model in (MusicFolder, Track, Scan):
            claimed += s.execute(update(model).where(model.account_id.is_(None)).values(account_id=account.id)).rowcount or 0
        for row in s.scalars(select(AppSetting).where(AppSetting.key.in_(("library.table", "library.filters", "ui.appearance")))):
            s.merge(UserPreference(account_id=account.id, key=row.key, value=row.value))
    try:
        legacy_token_path.unlink()  # el token sin cuenta ya no se usa nunca
    except OSError:
        pass
    return claimed


def delete_account_data(s: Session, account: Account, store: TokenStore) -> dict[str, int]:
    """Borra todos los datos locales de la cuenta (no toca Google Drive)."""
    s.execute(delete(Lyrics).where(Lyrics.account_id == account.id))
    tracks = s.execute(delete(Track).where(Track.account_id == account.id)).rowcount or 0
    from app.models import DriveFolderNode

    s.execute(delete(DriveFolderNode).where(DriveFolderNode.account_id == account.id))
    s.execute(delete(Scan).where(Scan.account_id == account.id))
    folders = s.execute(delete(MusicFolder).where(MusicFolder.account_id == account.id)).rowcount or 0
    s.execute(delete(UserPreference).where(UserPreference.account_id == account.id))
    end_account_sessions(s, account.id)
    s.delete(account)
    store.clear(account.id)
    return {"tracks": tracks, "folders": folders}
