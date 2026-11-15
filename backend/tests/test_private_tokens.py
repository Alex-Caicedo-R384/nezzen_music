import json
import sys
from dataclasses import asdict

import pytest

from app.services.drive.tokens import TokenSet, TokenStore

ACCOUNT = "12345678-1234-1234-1234-123456789abc"


def test_encrypted_token_roundtrip_and_legacy_upgrade(tmp_path, monkeypatch):
    from app.local import protection

    # Simular solo la frontera del SO, no el almacenamiento/persistencia.
    monkeypatch.setattr(protection, "is_windows", lambda: True)
    monkeypatch.setattr(protection, "_dpapi", lambda data, decrypt=False: data[::-1])
    store = TokenStore(tmp_path)
    value = TokenSet("secret-access", "secret-refresh", 1234, "readonly")
    store.path(ACCOUNT).parent.mkdir(parents=True)
    store.path(ACCOUNT).write_text(json.dumps(asdict(value)))
    assert store.load(ACCOUNT) == value
    assert b"secret-access" not in store.path(ACCOUNT).read_bytes()
    assert store.path(ACCOUNT).read_bytes().startswith(protection.MAGIC)
    assert store.load(ACCOUNT) == value
    store.save(ACCOUNT, value)
    assert store.load(ACCOUNT) == value


def test_failed_protection_preserves_existing_file(tmp_path, monkeypatch):
    from app.local import protection

    store = TokenStore(tmp_path)
    value = TokenSet("secret-access", "refresh", 1234, "readonly")
    store.save(ACCOUNT, value)
    before = store.path(ACCOUNT).read_bytes()
    monkeypatch.setattr(protection, "is_windows", lambda: True)
    def fail(data, decrypt=False):
        raise OSError("DPAPI unavailable")
    monkeypatch.setattr(protection, "_dpapi", fail)
    with pytest.raises(OSError):
        store.save(ACCOUNT, value)
    assert store.path(ACCOUNT).read_bytes() == before


@pytest.mark.skipif(sys.platform != "win32", reason="requiere DPAPI nativo")
def test_native_dpapi_roundtrip():
    from app.local.protection import protect, unprotect

    raw = b"synthetic-token-only"
    encrypted = protect(raw)
    assert raw not in encrypted
    assert unprotect(encrypted) == raw
