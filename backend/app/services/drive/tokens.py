"""Tokens OAuth por cuenta en archivos 0600, fuera de SQLite y del repositorio.

Nunca se devuelven al navegador ni se registran en logs.
"""
from __future__ import annotations

import json
import os
import re
import tempfile
import threading
from dataclasses import asdict, dataclass, field
from pathlib import Path

from app.local import protection

_SAFE_ID = re.compile(r"^[0-9a-f-]{36}$")


@dataclass
class TokenSet:
    access_token: str
    refresh_token: str | None
    expires_at: float  # epoch segundos
    scope: str
    token_type: str = "Bearer"
    email: str | None = None
    connected_utc: str | None = None
    client_profile: str = "developer"
    extra: dict = field(default_factory=dict)

    def __repr__(self) -> str:  # evita filtrar secretos en trazas
        return f"TokenSet(email={self.email!r}, scope={self.scope!r}, expires_at={self.expires_at})"


def _write_private(path: Path, data: dict) -> None:
    payload = protection.protect(json.dumps(data).encode("utf-8"))
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path.parent, 0o700)
    except OSError:
        pass
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".token-")
    try:
        if hasattr(os, "fchmod"):
            os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb") as fh:
            fh.write(payload)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _read(path: Path) -> TokenSet | None:
    try:
        raw = path.read_bytes()
    except OSError:
        return None
    # Fallos DPAPI no equivalen a desconexión y nunca sobrescriben el original.
    decoded = protection.unprotect(raw)
    try:
        data = json.loads(decoded)
        tokens = TokenSet(**data)
    except (ValueError, TypeError):
        return None
    if protection.is_windows() and not raw.startswith(protection.MAGIC):
        _write_private(path, data)
    return tokens


class TokenStore:
    """``<secrets>/accounts/<account_id>.json``. El ID de cuenta es un UUID generado por
    el backend (nunca un valor del cliente) y además se valida para evitar rutas."""

    def __init__(self, root: Path) -> None:
        self.root = root / "accounts"
        self._lock = threading.Lock()

    def path(self, account_id: str) -> Path:
        if not _SAFE_ID.match(account_id):
            raise ValueError("ID de cuenta inválido")
        return self.root / f"{account_id}.json"

    def load(self, account_id: str) -> TokenSet | None:
        with self._lock:
            return _read(self.path(account_id))

    def save(self, account_id: str, tokens: TokenSet) -> None:
        with self._lock:
            _write_private(self.path(account_id), asdict(tokens))

    def clear(self, account_id: str) -> None:
        with self._lock:
            try:
                self.path(account_id).unlink()
            except FileNotFoundError:
                pass


def read_legacy(path: Path) -> TokenSet | None:
    return _read(path)
