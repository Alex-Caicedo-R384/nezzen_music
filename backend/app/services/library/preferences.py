"""Preferencias persistentes (JSON) por cuenta, con lista blanca de claves."""
from __future__ import annotations

import json
from typing import Any

from sqlalchemy.orm import Session

from app.models import UserPreference

ALLOWED_KEYS = frozenset({"library.table", "library.filters", "ui.appearance", "enrichment.auto",
                          "player.queue", "player.settings", "player.speeds", "lyrics.settings", "cinema.settings",
                          "library.duplicates.dismissed"})
MAX_BYTES = 32 * 1024
# La cola guarda instantáneas de canciones (miles de entradas posibles).
KEY_MAX_BYTES = {"player.queue": 1024 * 1024, "player.speeds": 128 * 1024, "library.duplicates.dismissed": 512 * 1024}


class PreferenceError(ValueError):
    pass


def _check(key: str) -> None:
    if key not in ALLOWED_KEYS:
        raise PreferenceError(f"Clave no permitida: {key}")


def get_pref(s: Session, account_id: str, key: str) -> UserPreference | None:
    _check(key)
    return s.get(UserPreference, (account_id, key))


def set_pref(s: Session, account_id: str, key: str, value: Any) -> UserPreference:
    _check(key)
    raw = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if len(raw.encode()) > KEY_MAX_BYTES.get(key, MAX_BYTES):
        raise PreferenceError("Preferencia demasiado grande.")
    row = s.get(UserPreference, (account_id, key))
    if row is None:
        row = UserPreference(account_id=account_id, key=key, value=raw)
        s.add(row)
    else:
        row.value = raw
    s.flush()
    return row
