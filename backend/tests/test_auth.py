"""Inicio de sesión con Google, perfiles OAuth, sesiones, CSRF y aislamiento de cuentas."""
import json
import logging
import os
import stat
import time

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.services.drive.tokens import TokenStore
from tests.conftest import CSRF, login, start_auth, wait_sync


def make_client(settings, fake, **over):
    s = settings.model_copy(update=over)
    return TestClient(create_app(s, transport=httpx.MockTransport(fake.handler), sleep=lambda _: None), headers=CSRF)


def community_file(tmp_path, **cfg):
    p = tmp_path / "community.json"
    p.write_text(json.dumps({"client_id": "public-nezzen.apps.googleusercontent.com", "client_type": "desktop", "access_mode": "picker", **cfg}))
    return p


# --- perfiles ---------------------------------------------------------------
def test_providers_developer_available_community_pending(client):
    body = client.get("/api/auth/providers").json()
    prov = {p["profile"]: p for p in body["providers"]}
    assert prov["developer"]["available"] and prov["developer"]["scope"] == "drive.readonly"
    assert not prov["community"]["available"] and "no está registrado" in prov["community"]["reason"]
    assert body["default_profile"] == "developer"
    assert "test-secret" not in json.dumps(body)


def test_community_profile_is_default_when_distributed(settings, fake, tmp_path):
    with make_client(settings, fake, community_oauth_file=community_file(tmp_path)) as c:
        body = c.get("/api/auth/providers").json()
        com = next(p for p in body["providers"] if p["profile"] == "community")
        assert com["available"] and com["client_type"] == "desktop" and com["scope"] == "drive.file"
        assert body["default_profile"] == "community"


def test_invalid_community_file_is_unavailable(settings, fake, tmp_path):
    bad = tmp_path / "bad.json"
    bad.write_text('{"client_id": "x", "client_type": "web"}')  # un cliente web no es público
    with make_client(settings, fake, community_oauth_file=bad) as c:
        com = next(p for p in c.get("/api/auth/providers").json()["providers"] if p["profile"] == "community")
        assert not com["available"]


def test_no_profiles_is_503(settings, fake):
    with make_client(settings, fake, google_client_id=None, google_client_secret=None) as c:
        r = c.get("/api/auth/google/start", follow_redirects=False)
        assert r.status_code == 503 and r.json()["detail"]["code"] == "oauth_not_configured"


# --- inicio del flujo ------------------------------------------------------------
def test_start_uses_pkce_state_scope_and_cookie(client):
    r, q = start_auth(client)
    assert r.headers["location"].startswith("https://accounts.google.com/o/oauth2/v2/auth?")
    assert q["code_challenge_method"] == "S256" and len(q["code_challenge"]) >= 43
    assert q["scope"] == "https://www.googleapis.com/auth/drive.readonly"
    assert q["access_type"] == "offline" and q["prompt"] == "consent" and len(q["state"]) >= 32
    assert q["redirect_uri"] == "http://127.0.0.1:5173/api/auth/google/callback"
    cookie = r.headers["set-cookie"]
    assert "nezzen_oauth=" in cookie and "HttpOnly" in cookie and "samesite=lax" in cookie.lower()
    assert "test-secret" not in r.headers["location"]


def test_switch_account_forces_account_chooser(client):
    _r, q = start_auth(client, mode="switch")
    assert q["prompt"] == "consent select_account"


def test_picker_mode_uses_drive_file_and_onepick(settings, fake):
    with make_client(settings, fake, google_access_mode="picker") as c:
        _r, q = start_auth(c)
        assert q["scope"] == "https://www.googleapis.com/auth/drive.file"
        assert q["trigger_onepick"] == "true" and q["allow_folder_selection"] == "true" and q["prompt"] == "consent"


def test_community_public_client_exchanges_code_with_pkce_only(settings, fake, tmp_path):
    with make_client(settings, fake, community_oauth_file=community_file(tmp_path, access_mode="full")) as c:
        acc = login(c, fake, "alice")
        assert acc["client_profile"] == "community"
        exchange = next(r for r in fake.token_requests if r["grant_type"] == "authorization_code")
        assert "client_secret" not in exchange and exchange["code_verifier"]


# --- callback ---------------------------------------------------------------
def test_login_creates_private_tokens_and_httponly_session(client, fake, settings):
    _r, q = start_auth(client)
    fake.challenges["code-alice-1"] = q["code_challenge"]
    r = client.get("/api/auth/google/callback", params={"code": "code-alice-1", "state": q["state"]}, follow_redirects=False)
    assert r.headers["location"] == "http://127.0.0.1:5173/?auth=connected"
    cookies = r.headers.get_list("set-cookie")
    sess = next(c for c in cookies if c.startswith("nezzen_session="))
    assert "HttpOnly" in sess and "samesite=lax" in sess.lower()
    body = client.get("/api/auth/session").json()
    assert body["authenticated"] and body["account"]["email"] == "alice@example.com"
    path = TokenStore(settings.secrets_path).path(body["account"]["id"])
    if os.name == "nt":
        from app.local.protection import MAGIC
        assert path.read_bytes().startswith(MAGIC)
    else:
        assert stat.S_IMODE(os.stat(path).st_mode) == 0o600
    for url in ("/api/auth/session", "/api/health", "/api/auth/providers"):
        text = client.get(url).text
        assert "access-alice" not in text and "refresh-alice" not in text and "test-secret" not in text


def test_session_token_is_stored_hashed(client, fake):
    login(client, fake)
    raw = client.cookies.get("nezzen_session")
    with client.app.state.session_factory() as s:
        hashes = [h for (h,) in s.execute(__import__("sqlalchemy").text("SELECT token_hash FROM auth_sessions"))]
    assert raw not in hashes and len(hashes[0]) == 64


def test_state_is_single_use(client, fake):
    _r, q = start_auth(client)
    fake.challenges["code-alice-x"] = q["code_challenge"]
    params = {"code": "code-alice-x", "state": q["state"]}
    assert "auth=connected" in client.get("/api/auth/google/callback", params=params, follow_redirects=False).headers["location"]
    assert "auth=error" in client.get("/api/auth/google/callback", params=params, follow_redirects=False).headers["location"]


def test_rejects_forged_state(client):
    start_auth(client)
    r = client.get("/api/auth/google/callback", params={"code": "code-alice-1", "state": "forged"}, follow_redirects=False)
    assert "auth=error" in r.headers["location"]
    assert client.get("/api/auth/session").json()["authenticated"] is False


def test_rejects_callback_from_other_browser(client, fake):
    _r, q = start_auth(client)
    client.cookies.clear()
    fake.challenges["code-alice-1"] = q["code_challenge"]
    r = client.get("/api/auth/google/callback", params={"code": "code-alice-1", "state": q["state"]}, follow_redirects=False)
    assert "auth=error" in r.headers["location"]


def test_rejects_wrong_pkce_verifier(client, fake):
    _r, q = start_auth(client)
    fake.challenges["code-alice-1"] = "tampered"
    r = client.get("/api/auth/google/callback", params={"code": "code-alice-1", "state": q["state"]}, follow_redirects=False)
    assert "auth=error" in r.headers["location"]


def test_rejects_when_scope_not_granted(client, fake):
    fake.granted_scope = "openid"
    _r, q = start_auth(client)
    fake.challenges["code-alice-1"] = q["code_challenge"]
    r = client.get("/api/auth/google/callback", params={"code": "code-alice-1", "state": q["state"]}, follow_redirects=False)
    assert "auth=error" in r.headers["location"]


def test_user_cancels_consent(client):
    start_auth(client)
    r = client.get("/api/auth/google/callback", params={"error": "access_denied"}, follow_redirects=False)
    assert r.headers["location"].endswith("auth=cancelled&reason=access_denied")


def test_root_redirect_relay_completes_with_csrf_header(client, fake):
    _r, q = start_auth(client)
    fake.challenges["code-alice-r"] = q["code_challenge"]
    body = {"code": "code-alice-r", "state": q["state"]}
    assert client.post("/api/auth/google/complete", json=body, headers={"X-Nezzen-CSRF": ""}).status_code == 403
    r = client.post("/api/auth/google/complete", json=body)
    assert r.status_code == 200 and r.json()["account"]["email"] == "alice@example.com"
    assert "access-alice" not in r.text
    assert client.get("/api/auth/session").json()["authenticated"]


# --- tokens, sesiones, revocación -------------------------------------------------
def test_expired_access_token_is_refreshed(client, fake, connect, settings):
    acc = connect(expired=True)
    fake.valid_tokens = set()
    fake.refresh_valid = True
    assert client.get("/api/library/stats").status_code == 200
    fake.add_folder("M", "Música", "ROOT")
    assert client.get("/api/drive/folders").status_code == 200
    assert TokenStore(settings.secrets_path).load(acc["id"]).access_token.startswith("access-alice-")


def test_revoked_refresh_token_requires_reconnect(client, fake, connect):
    connect(expired=True)
    fake.refresh_valid = False
    r = client.get("/api/drive/folders")
    assert r.status_code == 401 and r.json()["detail"]["code"] == "drive_auth_required"


def test_forged_or_expired_session_is_rejected(client, fake):
    client.cookies.set("nezzen_session", "forged-token")
    assert client.get("/api/tracks").status_code == 401
    login(client, fake)
    with client.app.state.session_factory.begin() as s:
        s.execute(__import__("sqlalchemy").text("UPDATE auth_sessions SET expires_utc = '2000-01-01 00:00:00'"))
    assert client.get("/api/tracks").status_code == 401


def _library(client, fake):
    fake.add_folder("M", "Música", "ROOT")
    fake.add_file("a", "a.mp3", "M")
    assert client.post("/api/folders", json={"external_id": "M"}).status_code == 201
    wait_sync(client)


def test_logout_keeps_tokens_and_library(client, fake, settings):
    acc = login(client, fake)
    _library(client, fake)
    assert client.post("/api/auth/logout").json() == {"logged_out": True}
    assert client.get("/api/tracks").status_code == 401
    assert TokenStore(settings.secrets_path).load(acc["id"]) is not None
    login(client, fake)
    assert client.get("/api/tracks").json()["total"] == 1


def test_disconnect_revokes_clears_tokens_and_sessions(client, fake, settings):
    acc = login(client, fake)
    _library(client, fake)
    r = client.post("/api/auth/disconnect")
    assert r.json() == {"disconnected": True, "revoked_remotely": True}
    assert fake.revoked == ["refresh-alice"]
    assert TokenStore(settings.secrets_path).load(acc["id"]) is None
    assert client.get("/api/tracks").status_code == 401
    login(client, fake)
    assert client.get("/api/tracks").json()["total"] == 1  # biblioteca conservada


def test_delete_account_data_requires_confirmation(client, fake, settings):
    acc = login(client, fake)
    _library(client, fake)
    assert client.delete("/api/auth/account").status_code == 400
    r = client.delete("/api/auth/account", params={"confirm": True})
    assert r.json()["deleted"] and r.json()["tracks"] == 1 and r.json()["folders"] == 1
    assert TokenStore(settings.secrets_path).load(acc["id"]) is None
    login(client, fake)
    assert client.get("/api/tracks").json()["total"] == 0


def test_tokens_and_secret_never_logged(client, fake, caplog):
    caplog.set_level(logging.DEBUG)
    login(client, fake)
    _library(client, fake)
    client.post("/api/auth/disconnect")
    assert not any(x in caplog.text for x in ("access-alice", "refresh-alice", "test-secret"))


# --- CSRF ---------------------------------------------------------------
def test_unsafe_requests_need_csrf_header_and_local_origin(client, fake):
    login(client, fake)
    assert client.post("/api/auth/logout", headers={"X-Nezzen-CSRF": ""}).status_code == 403
    assert client.post("/api/auth/logout", headers={"Origin": "http://127.0.0.1:3000"}).status_code == 403
    assert client.put("/api/preferences/library.table", json={"value": 1}, headers={"X-Nezzen-CSRF": ""}).status_code == 403
    assert client.post("/api/auth/logout", headers={"Origin": "http://127.0.0.1:5173"}).status_code == 200


# --- aislamiento entre cuentas ----------------------------------------------------
def test_accounts_are_isolated(app, fake):
    fake.add_folder("M", "Música de Alice", "ROOT")
    fake.add_file("a", "alice.mp3", "M")
    fake.add_folder("B", "Música de Bob", "BOBROOT", owner="bob")
    fake.add_file("b", "bob.mp3", "B", owner="bob")
    with TestClient(app, headers=CSRF) as alice, TestClient(app, headers=CSRF) as bob:
        login(alice, fake, "alice")
        a_folder = alice.post("/api/folders", json={"external_id": "M"}).json()
        wait_sync(alice)
        alice.put("/api/preferences/library.table", json={"value": {"who": "alice"}})
        a_track = alice.get("/api/tracks").json()["items"][0]

        login(bob, fake, "bob")
        assert bob.get("/api/tracks").json()["total"] == 0
        assert bob.get("/api/folders").json() == []
        assert bob.get("/api/library/stats").json()["total"] == 0
        assert bob.get("/api/preferences/library.table").json()["value"] is None
        assert bob.get("/api/scans").json() == []
        assert bob.get("/api/scans/current").json() is None
        # acceso directo por ID a recursos de Alice → 404 (sin revelar su existencia)
        assert bob.get(f"/api/tracks/{a_track['id']}").status_code == 404
        assert bob.get(f"/api/tracks/{a_track['id']}/stream").status_code == 404
        assert bob.patch(f"/api/folders/{a_folder['id']}", json={"enabled": False}).status_code == 404
        assert bob.delete(f"/api/folders/{a_folder['id']}", params={"confirm": True}).status_code == 404
        assert bob.post("/api/scans", json={"folder_id": a_folder["id"]}).status_code == 404
        # Bob no puede registrar la carpeta de Alice: su token no la ve en Drive
        assert bob.post("/api/folders", json={"external_id": "M"}).status_code == 404
        assert bob.post("/api/folders", json={"external_id": "B"}).status_code == 201
        wait_sync(bob)
        assert [t["filename"] for t in bob.get("/api/tracks").json()["items"]] == ["bob.mp3"]
        assert [t["filename"] for t in alice.get("/api/tracks").json()["items"]] == ["alice.mp3"]
        assert alice.get("/api/preferences/library.table").json()["value"] == {"who": "alice"}
        assert alice.get("/api/health").json()["tracks"] == 1


def test_sync_uses_only_the_session_accounts_token(app, fake):
    fake.add_folder("M", "Música", "ROOT")
    fake.add_file("a", "a.mp3", "M")
    with TestClient(app, headers=CSRF) as alice:
        login(alice, fake, "alice")
        alice.post("/api/folders", json={"external_id": "M"})
        wait_sync(alice)
    drive_calls = [r for r in fake.drive_calls() if r.url.path != "/drive/v3/about"]
    assert drive_calls and all(fake.token_user[r.headers["authorization"][7:]] == "alice" for r in drive_calls)


def test_same_google_account_reuses_library(app, fake):
    with TestClient(app, headers=CSRF) as c1, TestClient(app, headers=CSRF) as c2:
        a1 = login(c1, fake, "alice")
        a2 = login(c2, fake, "alice")
        assert a1["id"] == a2["id"]  # misma cuenta = permissionId de Google, no un dato del navegador


# --- Google Picker (drive.file) ------------------------------------------------
def test_picker_login_registers_picked_folders_and_files(settings, fake):
    fake.add_folder("PF", "Elegida", "ROOT")
    fake.add_file("p1", "uno.mp3", "PF")
    fake.add_file("solo", "suelto.flac", "ROOT")
    fake.add_file("doc", "notas.txt", "ROOT", mime="text/plain")
    fake.granted_scope = "https://www.googleapis.com/auth/drive.file"
    with make_client(settings, fake, google_access_mode="picker") as c:
        _r, q = start_auth(c)
        fake.challenges["code-alice-p"] = q["code_challenge"]
        r = c.get("/api/auth/google/callback", follow_redirects=False,
                  params={"code": "code-alice-p", "state": q["state"], "picked_file_ids": "PF,solo,doc,nope"})
        assert "auth=connected" in r.headers["location"]
        wait_sync(c)
        folders = {f["name"]: f["kind"] for f in c.get("/api/folders").json()}
        assert folders == {"Elegida": "folder", "suelto.flac": "file"}
        assert {t["filename"] for t in c.get("/api/tracks").json()["items"]} == {"uno.mp3", "suelto.flac"}
        assert c.get("/api/drive/folders").status_code == 409  # sin explorador en modo Picker
        assert c.post("/api/folders", json={"external_id": "PF"}).status_code == 409


def test_pick_requires_session_and_same_account(settings, fake):
    fake.granted_scope = "https://www.googleapis.com/auth/drive.file"
    with make_client(settings, fake, google_access_mode="picker") as c:
        assert c.get("/api/auth/google/start", params={"mode": "pick"}, follow_redirects=False).status_code == 401
        login(c, fake, "alice")
        _r, q = start_auth(c, mode="pick")
        fake.challenges["code-bob-p"] = q["code_challenge"]
        r = c.get("/api/auth/google/callback", follow_redirects=False,
                  params={"code": "code-bob-p", "state": q["state"], "picked_file_ids": "x"})
        assert "auth=error" in r.headers["location"] and "distinta" in r.headers["location"]


def test_pick_mode_rejected_for_full_access_profile(client, fake):
    login(client, fake)
    r = client.get("/api/auth/google/start", params={"mode": "pick"}, follow_redirects=False)
    assert r.status_code == 400


def test_edit_mode_allowed_for_full_access_profile(client, fake):
    login(client, fake)
    r = client.get("/api/auth/google/start", params={"mode": "edit"}, follow_redirects=False)
    assert r.status_code == 302
    from urllib.parse import parse_qs, urlparse
    q = {k: v[0] for k, v in parse_qs(urlparse(r.headers["location"]).query).items()}
    assert "https://www.googleapis.com/auth/drive.file" in q["scope"]
    assert q["include_granted_scopes"] == "true"
    assert q["prompt"] == "consent"
    fake.challenges["code-alice-edit"] = q["code_challenge"]
    fake.granted_scope = "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file"
    cb = client.get("/api/auth/google/callback", params={"code": "code-alice-edit", "state": q["state"]}, follow_redirects=False)
    assert cb.status_code == 302
    assert "auth=edited" in cb.headers["location"]


# --- actualización desde la Entrega B -------------------------------------------
def _legacy(settings, email):
    settings.secrets_path.mkdir(parents=True, exist_ok=True)
    settings.legacy_token_path.write_text(json.dumps({"access_token": "old", "refresh_token": "old-r", "expires_at": time.time(),
                                                      "scope": "", "email": email}))


def _legacy_rows(app):
    from app.models import MusicFolder, Track

    with app.state.session_factory.begin() as s:
        f = MusicFolder(account_id=None, external_id="L", name="Legado", path="Legado")
        s.add(f)
        s.flush()
        s.add(Track(account_id=None, folder_id=f.id, external_id="lt", path="Legado/x.mp3", filename="x.mp3", extension="mp3", title="x"))


@pytest.mark.parametrize("email,claimed", [("alice@example.com", 1), ("otra@example.com", 0)])
def test_legacy_data_claimed_only_by_matching_account(app, fake, settings, email, claimed):
    with TestClient(app, headers=CSRF) as c:
        _legacy(settings, email)
        _legacy_rows(app)
        login(c, fake, "alice")
        assert c.get("/api/tracks").json()["total"] == claimed
        assert not settings.legacy_token_path.exists()


def test_picker_folder_without_visible_content_is_partial_not_completed(settings, fake):
    fake.add_folder("EMPTY", "música", "ROOT")
    fake.granted_scope = "https://www.googleapis.com/auth/drive.file"
    with make_client(settings, fake, google_access_mode="picker") as c:
        _r, q = start_auth(c)
        fake.challenges["code-alice-e"] = q["code_challenge"]
        c.get("/api/auth/google/callback", follow_redirects=False,
              params={"code": "code-alice-e", "state": q["state"], "picked_file_ids": "EMPTY"})
        job = wait_sync(c)
        assert job["status"] == "partial" and "drive.file" in job["message"]
        assert c.get("/api/folders").json()[0]["last_scan_status"] == "partial"


def test_scope_upgrade_requires_new_authorization(settings, fake):
    fake.granted_scope = "https://www.googleapis.com/auth/drive.file"
    with make_client(settings, fake, google_access_mode="picker") as c:
        acc = login(c, fake, "alice")
        cookies = dict(c.cookies)
    with make_client(settings, fake, google_access_mode="full") as c:
        c.cookies.update(cookies)
        assert c.get("/api/auth/session").json()["account"] is None  # token solo con drive.file
        assert c.get("/api/folders").status_code == 401
        fake.granted_scope = "https://www.googleapis.com/auth/drive.readonly"
        again = login(c, fake, "alice")
        assert again["id"] == acc["id"] and again["access_mode"] == "full"  # misma biblioteca


def test_google_start_edit_mode_requires_login(client):
    r = client.get("/api/auth/google/start?mode=edit")
    assert r.status_code == 401


def test_google_start_edit_mode_requests_drive_file_by_default(client, fake):
    login(client, fake, "alice")
    r, q = start_auth(client, mode="edit")
    assert "https://www.googleapis.com/auth/drive.file" in q["scope"]


def test_google_start_edit_mode_rejects_global_write_scope(client, fake):
    login(client, fake, "alice")
    r = client.get("/api/auth/google/start", params={"mode": "edit", "scope": "drive"}, follow_redirects=False)
    assert r.status_code == 422

