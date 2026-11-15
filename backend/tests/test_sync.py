"""Sincronización con Drive simulado: completa, incremental, errores y seguridad."""
import pytest

from tests.conftest import wait_sync
from tests.fake_drive import Fault


@pytest.fixture
def lib(fake):
    fake.add_folder("M", "Música", "ROOT")
    fake.add_folder("R", "Rock", "M")
    fake.add_folder("J", "Jazz", "M")
    fake.add_file("a", "Alpha.mp3", "M", size=100, modified="2026-03-01T10:00:00Z")
    fake.add_file("b", "Beta.FLAC", "R", size=200, mime="application/octet-stream")
    fake.add_file("c", "Gamma.opus", "J", size=300, mime="audio/ogg")
    fake.add_file("d", "SinExtension", "J", size=50, mime="audio/x-m4a", ext=None)
    fake.add_file("n1", "notas.txt", "M", mime="text/plain")
    fake.add_file("n2", "cover.jpg", "R", mime="image/jpeg")
    fake.add_file("n3", "fake.mp3.doc", "R", mime="audio/mpeg")  # MIME engañoso
    fake.files["g"] = {"id": "g", "name": "Doc", "mimeType": "application/vnd.google-apps.document", "parents": ["M"], "trashed": False, "_owner": "alice"}
    return fake


def add_and_sync(client, folder="M"):
    r = client.post("/api/folders", json={"external_id": folder})
    assert r.status_code == 201, r.text
    job = wait_sync(client)
    return r.json(), job


def tracks(client, **params):
    return {t["filename"]: t for t in client.get("/api/tracks", params={"limit": 500, **params}).json()["items"]}


def test_requires_session(client, lib):
    for method, path in (("post", "/api/folders"), ("post", "/api/scans"), ("get", "/api/tracks"), ("get", "/api/folders"),
                         ("get", "/api/library/stats"), ("get", "/api/scans/current"), ("get", "/api/drive/folders")):
        r = getattr(client, method)(path, **({"json": {"external_id": "M"}} if method == "post" else {}))
        assert r.status_code == 401 and r.json()["detail"]["code"] == "auth_required", path


def test_full_sync_discovers_audio_by_extension_and_mime_fallback(client, lib, connect):
    connect()
    folder, job = add_and_sync(client)
    assert folder["path"] == "Mi unidad/Música" and folder["name"] == "Música"
    assert job["status"] == "completed" and job["files_added"] == 4
    t = tracks(client)
    assert set(t) == {"Alpha.mp3", "Beta.FLAC", "Gamma.opus", "SinExtension"}
    assert t["Beta.FLAC"]["extension"] == "flac" and t["SinExtension"]["extension"] == "m4a"
    a = t["Alpha.mp3"]
    assert a["title"] == "Alpha" and a["title_is_provisional"] and a["artist"] is None  # sin inventar
    assert a["enrichment_state"] == "pending" and a["availability"] == "available"
    detail = client.get(f"/api/tracks/{a['id']}").json()
    assert detail["external_id"] == "a" and detail["md5_checksum"] == "abc" and detail["path"] == "Música/Alpha.mp3"
    # nunca se descarga contenido durante el descubrimiento
    assert not any("alt=media" in str(r.url) for r in lib.requests)
    folders = client.get("/api/folders").json()
    assert folders[0]["track_count"] == 4 and folders[0]["last_scan_status"] == "completed"
    from app.models import Account

    with client.app.state.session_factory() as s:
        assert s.query(Account).one().changes_token is not None  # token de cambios por cuenta


def test_resync_is_idempotent_no_duplicates(client, lib, connect):
    connect()
    add_and_sync(client)
    client.post("/api/scans", json={"mode": "full"})
    job = wait_sync(client)
    assert job["files_added"] == 0 and job["files_unchanged"] == 4
    assert client.get("/api/tracks").json()["total"] == 4


def test_file_with_two_parents_is_one_track(client, lib, connect):
    connect()
    lib.add_file("dup", "Dup.mp3", "R", parents=["R", "J"])
    add_and_sync(client)
    assert client.get("/api/tracks", params={"q": "dup"}).json()["total"] == 1


def test_nested_or_duplicate_root_rejected(client, lib, connect):
    connect()
    add_and_sync(client)
    assert client.post("/api/folders", json={"external_id": "M"}).status_code == 409
    assert client.post("/api/folders", json={"external_id": "R"}).status_code == 409


def test_containing_root_rejected(client, lib, connect):
    connect()
    add_and_sync(client, "R")
    r = client.post("/api/folders", json={"external_id": "M"})
    assert r.status_code == 409 and "Rock" in r.json()["detail"]


def test_non_folder_rejected(client, lib, connect):
    connect()
    assert client.post("/api/folders", json={"external_id": "a"}).status_code == 422


def test_incremental_changes_api(client, lib, connect):
    connect()
    add_and_sync(client)
    before = tracks(client)
    lib.update("a", name="Alpha (remaster).mp3", size="150", modifiedTime="2026-04-01T00:00:00Z", md5Checksum="new")
    lib.add_file("e", "Delta.wav", "R", record=True)
    lib.update("b", trashed=True)
    lib.update("c", parents=["ROOT"])  # movido fuera de la biblioteca
    lib.add_folder("NEW", "Nueva", "M", record=True)
    lib.add_file("f", "Epsilon.aac", "NEW")
    lib.add_file("x", "Fuera.mp3", "ROOT", record=True)  # no pertenece a la biblioteca
    client.post("/api/scans", json={"mode": "incremental"})
    job = wait_sync(client)
    assert job["status"] == "completed" and job["mode"] == "incremental"
    every = ["available", "unavailable", "missing", "trashed"]
    t = tracks(client, availability=every)
    renamed = t["Alpha (remaster).mp3"]
    assert renamed["id"] == before["Alpha.mp3"]["id"]  # ID estable de Drive conserva el registro
    assert renamed["size_bytes"] == 150 and renamed["sync_state"] == "changed"
    assert "Delta.wav" in t and "Epsilon.aac" in t and "Fuera.mp3" not in t
    assert t["Beta.FLAC"]["availability"] == "trashed"
    assert t["Gamma.opus"]["availability"] == "missing"
    assert client.get("/api/tracks", params={"availability": every}).json()["total"] == 6  # nada se borró
    assert [x["filename"] for x in client.get("/api/tracks", params={"availability": "trashed"}).json()["items"]] == ["Beta.FLAC"]
    # La canción en la papelera queda fuera de la vista por defecto (el registro se conserva).
    visible = tracks(client)
    assert "Beta.FLAC" not in visible and len(visible) == 5
    assert client.get("/api/tracks/search", params={"q": "Beta"}).json()["total"] == 0
    assert t["Beta.FLAC"]["id"] not in client.get("/api/tracks/ids").json()["ids"]  # no entra en colas
    # Restaurada en Drive: vuelve a aparecer.
    lib.update("b", trashed=False)
    client.post("/api/scans", json={"mode": "incremental"})
    wait_sync(client)
    assert tracks(client)["Beta.FLAC"]["availability"] == "available"


def test_incremental_token_not_advanced_on_error(client, lib, connect):
    connect()
    add_and_sync(client)
    lib.add_file("e", "Delta.wav", "R", record=True)
    token_before = client.app.state.session_factory().execute(
        __import__("sqlalchemy").text("SELECT value FROM app_settings WHERE key='drive.changes_token'")).scalar()
    lib.faults = [Fault(500) for _ in range(10)]
    client.post("/api/scans", json={"mode": "incremental"})
    job = wait_sync(client)
    assert job["status"] == "failed"
    with client.app.state.session_factory() as s:
        after = s.execute(__import__("sqlalchemy").text("SELECT value FROM app_settings WHERE key='drive.changes_token'")).scalar()
    assert after == token_before
    lib.faults = []
    client.post("/api/scans", json={"mode": "incremental"})
    assert wait_sync(client)["status"] == "completed"
    assert "Delta.wav" in tracks(client)


def test_full_sync_marks_missing_only_when_complete(client, lib, connect):
    connect()
    add_and_sync(client)
    lib.files.pop("a")
    client.post("/api/scans", json={"mode": "full"})
    job = wait_sync(client)
    assert job["files_missing"] == 1
    assert tracks(client)["Alpha.mp3"]["availability"] == "missing"
    # reaparece → vuelve a estar disponible con el mismo registro
    lib.add_file("a", "Alpha.mp3", "M", size=100, modified="2026-03-01T10:00:00Z")
    client.post("/api/scans", json={"mode": "full"})
    wait_sync(client)
    assert tracks(client)["Alpha.mp3"]["availability"] == "available"


def test_unreadable_subfolder_is_partial_without_missing(client, lib, connect):
    connect()
    add_and_sync(client)
    lib.faults = [Fault(403, "insufficientFilePermissions", path_contains="%27R%27")]
    client.post("/api/scans", json={"mode": "full"})
    job = wait_sync(client)
    assert job["status"] == "partial" and job["errors_count"] == 1
    assert tracks(client)["Beta.FLAC"]["availability"] == "available"


@pytest.mark.parametrize("fault", [Fault(503), Fault(429), Fault(0, network=True)])
def test_network_or_quota_failure_never_marks_missing(client, lib, connect, fault):
    connect()
    add_and_sync(client)
    lib.files.pop("a")
    lib.faults = [Fault(fault.status, fault.reason, network=fault.network) for _ in range(10)]
    client.post("/api/scans", json={"mode": "full"})
    assert wait_sync(client)["status"] == "failed"
    assert all(t["availability"] == "available" for t in tracks(client).values())


def test_auth_failure_never_marks_missing(client, lib, connect, fake):
    connect()
    add_and_sync(client)
    lib.files.pop("a")
    fake.valid_tokens = set()
    fake.refresh_valid = False
    client.post("/api/scans", json={"mode": "full"})
    job = wait_sync(client)
    assert job["status"] == "failed"
    assert all(t["availability"] == "available" for t in tracks(client).values())
    assert client.get("/api/folders").json()[0]["status"] == "auth_required"


def test_root_trashed_marks_unavailable_not_deleted(client, lib, connect):
    connect()
    add_and_sync(client)
    lib.files["M"]["trashed"] = True
    client.post("/api/scans", json={"mode": "full"})
    wait_sync(client)
    assert {t["availability"] for t in tracks(client).values()} == {"unavailable"}
    assert client.get("/api/folders").json()[0]["status"] == "unavailable"


def test_cancellation_keeps_records_and_marks_nothing(client, lib, connect):
    connect()
    add_and_sync(client)
    lib.files.pop("a")
    lib.faults = [Fault(503) for _ in range(3)]  # ralentiza para cancelar a mitad
    client.post("/api/scans", json={"mode": "full"})
    client.post("/api/scans/current/cancel")
    job = wait_sync(client)
    assert job["status"] in ("cancelled", "completed")
    if job["status"] == "cancelled":
        assert all(t["availability"] == "available" for t in tracks(client).values())


def test_only_one_sync_at_a_time(client, lib, connect):
    connect()
    client.post("/api/folders", json={"external_id": "M", "sync_now": False})
    lib.faults = [Fault(503) for _ in range(3)]
    assert client.post("/api/scans", json={"mode": "full"}).status_code == 202
    second = client.post("/api/scans", json={"mode": "full"})
    if client.get("/api/scans/current").json()["status"] == "running":
        assert second.status_code == 409
    wait_sync(client)


def test_confirm_missing_is_explicit_and_revalidated(client, lib, connect):
    connect()
    folder, _ = add_and_sync(client)
    lib.files.pop("a")
    client.post("/api/scans", json={"mode": "full"})
    wait_sync(client)
    assert client.post(f"/api/folders/{folder['id']}/confirm-missing").status_code == 400
    r = client.post(f"/api/folders/{folder['id']}/confirm-missing", params={"confirm": True})
    assert r.json() == {"confirmed_deleted": 1}
    assert "Alpha.mp3" not in tracks(client)  # deleted se oculta por defecto
    assert tracks(client, availability="deleted")["Alpha.mp3"]["availability"] == "deleted"


def test_remove_folder_requires_confirmation(client, lib, connect):
    connect()
    folder, _ = add_and_sync(client)
    assert client.delete(f"/api/folders/{folder['id']}").status_code == 400
    assert client.get("/api/tracks").json()["total"] == 4
    r = client.delete(f"/api/folders/{folder['id']}", params={"confirm": True})
    assert r.json() == {"removed": True, "tracks_removed": 4}
    assert client.get("/api/folders").json() == []
    assert client.get("/api/scans").json()[0]["folder_id"] is None  # historial conservado


def test_update_folder(client, lib, connect):
    connect()
    folder, _ = add_and_sync(client)
    r = client.patch(f"/api/folders/{folder['id']}", json={"name": "Mi música", "enabled": False})
    assert r.json()["name"] == "Mi música" and r.json()["enabled"] is False
    assert client.post("/api/scans", json={}).status_code == 409  # ninguna habilitada


def test_browse_lists_folders_and_audio_count(client, lib, connect):
    connect()
    r = client.get("/api/drive/folders", params={"parent": "M"}).json()
    assert [i["name"] for i in r["items"]] == ["Jazz", "Rock"]
    assert r["audio_count"] == 1


def test_large_folder_paginated_and_batched(client, fake, connect, settings):
    connect()
    fake.page_size_cap = 7
    fake.add_folder("BIG", "Grande", "ROOT")
    for i in range(40):
        fake.add_file(f"big{i}", f"pista {i:03}.mp3", "BIG")
    add_and_sync(client, "BIG")
    assert client.get("/api/tracks").json()["total"] == 40
    lists = [r for r in fake.drive_calls() if r.url.path == "/drive/v3/files"]
    assert len(lists) == 6  # ceil(40/7)


def test_interrupted_scans_marked_on_startup(settings, fake):
    import httpx
    from fastapi.testclient import TestClient

    from app.main import create_app
    from app.models import Scan

    with TestClient(create_app(settings, transport=httpx.MockTransport(fake.handler))) as c:
        with c.app.state.session_factory.begin() as s:
            s.add(Scan(mode="full", status="running"))
    with TestClient(create_app(settings, transport=httpx.MockTransport(fake.handler))) as c:
        with c.app.state.session_factory() as s:
            assert s.query(Scan).one().status == "interrupted"
