"""Entrega E2: letras locales, audio sintético y Drive simulado, sin red real."""
import pytest
from mutagen.id3 import ID3, USLT
from sqlalchemy import delete

from app.models import Account, AuthSession, Lyrics, Track
from app.services.auth.accounts import delete_account_data
from app.services.drive.client import DriveClient
from tests import audio_fixtures as af
from tests.conftest import login, wait_sync
from tests.fake_drive import Fault
from tests.test_enrichment import enrich, setup_lib


@pytest.fixture
def alice(client, fake):
    return login(client, fake, "alice")


def audio_with_lyrics(tmp_path, text="Primera línea\nSegunda línea"):
    path = tmp_path / "lyrics-fixture.mp3"
    path.write_bytes(af.mp3())
    tags = ID3(path)
    tags.add(USLT(encoding=3, lang="spa", desc="", text=text))
    tags.save(path)
    return path.read_bytes()


def library(client, fake, audio=None):
    return setup_lib(client, fake, {"audio": ("Canción.mp3", audio or af.mp3())})["Canción.mp3"]


def sidecar(fake, text="[00:01.00]Primera\n[00:02.500]Segunda", fid="lrc", name="Canción.lrc"):
    data = text.encode("utf-8")
    fake.add_file(fid, name, "M", size=len(data), mime="text/plain")
    fake.content[fid] = data


def test_get_is_cache_only_and_initially_not_loaded(client, fake, alice):
    track = library(client, fake)
    before = len(fake.drive_calls())
    out = client.get(f"/api/tracks/{track['id']}/lyrics")
    assert out.status_code == 200
    assert out.json() == {"track_id": track["id"], "status": "not_loaded", "source": None,
                          "synced": False, "content": None, "lines": [], "offset_ms": 0,
                          "error": None, "updated_utc": None}
    assert len(fake.drive_calls()) == before


def test_refresh_embedded_is_partial_and_takes_priority_over_lrc(client, fake, alice, tmp_path):
    data = audio_with_lyrics(tmp_path)
    track = library(client, fake, data)
    sidecar(fake)
    response = client.post(f"/api/tracks/{track['id']}/lyrics/refresh")
    assert response.status_code == 200
    out = response.json()
    assert out["status"] == "available" and out["source"] == "embedded" and not out["synced"]
    assert out["content"] == "Primera línea\nSegunda línea" and out["lines"] == []
    media = fake.media_requests()
    assert media and all("/audio" in r.url.path and r.headers.get("Range") for r in media)
    assert fake.media_bytes < len(data) / 2
    before = len(fake.drive_calls())
    assert client.get(f"/api/tracks/{track['id']}/lyrics").json() == out
    assert len(fake.drive_calls()) == before


def test_enrichment_caches_embedded_lyrics_without_extra_reads(client, fake, alice, tmp_path):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    assert enrich(client, [track["id"]])["enriched"] == 1
    before = len(fake.drive_calls())
    out = client.get(f"/api/tracks/{track['id']}/lyrics").json()
    assert out["source"] == "embedded" and out["status"] == "available"
    assert out["content"] == "Primera línea\nSegunda línea"
    assert len(fake.drive_calls()) == before


def test_enrichment_preserves_previous_lyrics_and_error(client, fake, alice, tmp_path):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    with client.app.state.session_factory.begin() as s:
        s.add(Lyrics(track_id=track["id"], account_id=alice["id"], source="embedded", synced=True,
                     content="[00:01.00]Anterior", fingerprint="md5:md5-audio", error="Error anterior"))
    assert enrich(client, [track["id"]])["enriched"] == 1
    out = client.get(f"/api/tracks/{track['id']}/lyrics").json()
    assert out["status"] == "error" and out["error"] == "Error anterior" and out["content"] == "[00:01.00]Anterior"


def test_refresh_finds_same_folder_lrc_and_offset_is_local(client, fake, alice):
    track = library(client, fake)
    sidecar(fake, "[offset:100]\n[00:01.00]Primera\n[00:02.500]Segunda", name="Canción.LRC")
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh").json()
    assert out["status"] == "available" and out["source"] == "lrc_file" and out["synced"]
    assert out["lines"] == [{"time_ms": 900, "text": "Primera"}, {"time_ms": 2400, "text": "Segunda"}]
    updated = client.patch(f"/api/tracks/{track['id']}/lyrics", json={"offset_ms": 350}).json()
    assert updated["offset_ms"] == 350 and updated["lines"] == out["lines"]
    refreshed = client.post(f"/api/tracks/{track['id']}/lyrics/refresh").json()
    assert refreshed["offset_ms"] == 350
    assert client.patch(f"/api/tracks/{track['id']}/lyrics", json={"offset_ms": 600001}).status_code == 422


@pytest.mark.parametrize("encoding", ["utf-8", "utf-8-sig", "utf-16", "utf-16-be"])
def test_lrc_decodes_unicode_and_windows_bom_encodings(client, fake, alice, encoding):
    track = library(client, fake)
    data = "[00:01.00]Canción en español\r\n[00:02.00]別の行".encode(encoding)
    if encoding == "utf-16-be":
        data = b"\xfe\xff" + data
    # Nombre Unicode descompuesto y extensión en mayúsculas, mismo stem/carpeta.
    fake.add_file("lrc", "Cancio\u0301n.LRC", "M", size=len(data), mime="text/plain")
    fake.content["lrc"] = data
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh").json()
    assert out["status"] == "available" and out["source"] == "lrc_file"
    assert out["lines"] == [{"time_ms": 1000, "text": "Canción en español"}, {"time_ms": 2000, "text": "別の行"}]


@pytest.mark.parametrize("data", [b"[00:01.00]Canci\xf3n", b"\xff\xfe\x00", b"[00:01.00]\x00c\x00a\x00n\x00"])
def test_invalid_or_unmarked_lrc_encoding_is_an_error(client, fake, alice, data):
    track = library(client, fake)
    fake.add_file("lrc", "Canción.lrc", "M", size=len(data), mime="text/plain")
    fake.content["lrc"] = data
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh").json()
    assert out["status"] == "error" and out["error"] and out["content"] is None


def test_sidecar_resolution_ignores_other_folders_and_drive_shortcuts(client, fake, alice):
    track = library(client, fake)
    fake.add_folder("other", "Other", "ROOT")
    fake.add_file("elsewhere", "Canción.lrc", "other", mime="text/plain")
    fake.content["elsewhere"] = b"[00:01.00]Wrong folder"
    fake.add_file("shortcut", "Canción.lrc", "M", mime="application/vnd.google-apps.shortcut")
    fake.content["shortcut"] = b"[00:01.00]Shortcut should not be read"
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh").json()
    assert out["status"] == "none"
    assert all("elsewhere" not in r.url.path and "shortcut" not in r.url.path for r in fake.media_requests())


def test_lrc_transfer_stays_bounded_when_drive_reports_a_wrong_size(client, fake, alice):
    track = library(client, fake)
    fake.add_file("lrc", "Canción.lrc", "M", size=20, mime="text/plain")
    fake.content["lrc"] = b"x" * (1024 * 1024)
    before = fake.media_bytes
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh").json()
    assert out["status"] == "error" and "128" in out["error"]
    assert fake.media_bytes - before < 512 * 1024


def test_invalid_embedded_preserves_metadata_and_does_not_become_absence(client, fake, alice, tmp_path):
    track = library(client, fake, audio_with_lyrics(tmp_path, "[00:01.00]Válida\n[00:99.00]Rota"))
    job = enrich(client, [track["id"]])
    assert job["enriched"] == 1
    detail = client.get(f"/api/tracks/{track['id']}").json()
    assert detail["title"] == "Título" and detail["artist"] == "Artista" and detail["enrichment_state"] == "enriched"
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh").json()
    assert out["status"] == "error" and out["content"] is None


def test_invalid_embedded_can_fall_back_to_a_valid_lrc(client, fake, alice, tmp_path):
    track = library(client, fake, audio_with_lyrics(tmp_path, "[00:01.00]Válida\n[00:99.00]Rota"))
    sidecar(fake)
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh").json()
    assert out["status"] == "available" and out["source"] == "lrc_file" and out["error"] is None


def test_manual_import_overrides_refresh_enrichment_and_changed_fingerprint(client, fake, alice, tmp_path):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    url = f"/api/tracks/{track['id']}/lyrics"
    saved = client.put(url, json={"content": "[00:03.00]Mi corrección", "format": "lrc"})
    assert saved.status_code == 200
    assert saved.json()["source"] == "manual" and saved.json()["lines"] == [{"time_ms": 3000, "text": "Mi corrección"}]
    before = len(fake.drive_calls())
    assert client.post(url + "/refresh").json()["content"] == "[00:03.00]Mi corrección"
    assert len(fake.drive_calls()) == before
    enrich(client, [track["id"]])
    fake.update("audio", md5Checksum="changed")
    client.post("/api/scans", json={"mode": "incremental"})
    wait_sync(client)
    assert client.get(url).json()["source"] == "manual"
    assert client.get(url).json()["status"] == "available"


def test_manual_text_remains_unsynced_and_settings_persist(client, fake, alice):
    track = library(client, fake)
    out = client.put(f"/api/tracks/{track['id']}/lyrics", json={"content": "[00:01]Texto literal", "format": "text"}).json()
    assert not out["synced"] and out["lines"] == []
    settings = {"font": "serif", "size": 24, "align": "center", "autoScroll": True}
    assert client.put("/api/preferences/lyrics.settings", json={"value": settings}).status_code == 200
    assert client.get("/api/preferences/lyrics.settings").json()["value"] == settings


@pytest.mark.parametrize("body", [{"content": ""}, {"content": "[00:99]Rota", "format": "lrc"},
                                  {"content": "é" * (65536 + 1)}, {"content": "Local", "source": "embedded"}])
def test_invalid_manual_inputs_are_rejected_without_replacing_previous_lyrics(client, fake, alice, body):
    track = library(client, fake)
    url = f"/api/tracks/{track['id']}/lyrics"
    client.put(url, json={"content": "Anterior"})
    response = client.put(url, json=body)
    assert response.status_code == 422
    assert client.get(url).json()["content"] == "Anterior"


def test_reset_removes_local_override_and_restores_original_on_refresh(client, fake, alice, tmp_path):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    url = f"/api/tracks/{track['id']}/lyrics"
    client.put(url, json={"content": "Manual"})
    assert client.delete(url).status_code == 200
    assert client.get(url).json()["status"] == "not_loaded"
    assert client.post(url + "/refresh").json()["source"] == "embedded"


def test_missing_lyrics_are_cached_only_after_successful_reads(client, fake, alice):
    track = library(client, fake)
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh").json()
    assert out["status"] == "none" and out["source"] == "none" and out["content"] is None
    before = len(fake.drive_calls())
    assert client.get(f"/api/tracks/{track['id']}/lyrics").json() == out
    assert len(fake.drive_calls()) == before


def test_automatic_cache_becomes_not_loaded_when_file_changes(client, fake, alice, tmp_path):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    client.post(f"/api/tracks/{track['id']}/lyrics/refresh")
    with client.app.state.session_factory.begin() as s:
        s.get(Track, track["id"]).md5_checksum = "changed"
    before = len(fake.drive_calls())
    assert client.get(f"/api/tracks/{track['id']}/lyrics").json()["status"] == "not_loaded"
    assert len(fake.drive_calls()) == before


@pytest.mark.parametrize("cached_source", ["lrc_file", "none"])
@pytest.mark.parametrize("change", ["rename", "move"])
def test_sidecar_and_absence_cache_follow_filename_and_folder_with_unchanged_audio(client, fake, alice, cached_source, change):
    track = library(client, fake)
    url = f"/api/tracks/{track['id']}/lyrics"
    if cached_source == "lrc_file":
        sidecar(fake, "[00:01.00]Anterior")
    original = client.post(url + "/refresh").json()
    assert original["source"] == cached_source
    if change == "rename":
        fake.update("audio", name="Otra.mp3")
        sidecar(fake, "[00:01.00]Nueva asociación", fid="new-lrc", name="Otra.lrc")
    else:
        fake.add_folder("sub", "Otra carpeta", "M")
        fake.update("audio", parents=["sub"])
    client.post("/api/scans", json={"mode": "full"})
    wait_sync(client)
    with client.app.state.session_factory() as s:
        assert s.get(Track, track["id"]).md5_checksum == "md5-audio"
    before = len(fake.drive_calls())
    out = client.get(url).json()
    assert out["status"] == "not_loaded" and out["content"] is None
    assert len(fake.drive_calls()) == before
    refreshed = client.post(url + "/refresh").json()
    if change == "rename":
        assert refreshed["source"] == "lrc_file" and refreshed["content"] == "[00:01.00]Nueva asociación"
    else:
        assert refreshed["status"] == "none" and refreshed["content"] is None


@pytest.mark.parametrize("changed", [{"md5Checksum": "remote-version"}, {"name": "Otra.mp3"}, {"parents": ["ROOT"]}])
def test_refresh_requires_sync_when_drive_metadata_already_differs(client, fake, alice, tmp_path, changed):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    fake.update("audio", **changed)
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh")
    assert out.status_code == 409
    assert not fake.media_requests()
    with client.app.state.session_factory() as s:
        assert s.get(Lyrics, track["id"]) is None


@pytest.mark.parametrize("changed", [{"md5Checksum": "changed-mid-read"}, {"name": "Movida.mp3"}, {"parents": ["ROOT"]}])
def test_refresh_revalidates_drive_audio_without_waiting_for_library_sync(client, fake, alice, tmp_path, monkeypatch, changed):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    url = f"/api/tracks/{track['id']}/lyrics"
    original = client.post(url + "/refresh").json()
    original_read = DriveClient.read_range
    updated = False

    def interleaved_read(remote, *args):
        nonlocal updated
        data = original_read(remote, *args)
        if not updated:
            updated = True
            fake.update("audio", **changed)
        return data

    monkeypatch.setattr(DriveClient, "read_range", interleaved_read)
    response = client.post(url + "/refresh")
    assert updated and response.status_code == 409
    assert client.get(url).json() == original


@pytest.mark.parametrize("changed", [{"md5Checksum": "changed-mid-read"}, {"name": "Otra.lrc"}, {"parents": ["ROOT"]}])
def test_refresh_revalidates_drive_lrc_after_its_bounded_read(client, fake, alice, monkeypatch, changed):
    track = library(client, fake)
    sidecar(fake)
    original_read = DriveClient.download_limited

    def interleaved_read(remote, fid, maximum):
        data = original_read(remote, fid, maximum)
        fake.update(fid, **changed)
        return data

    monkeypatch.setattr(DriveClient, "download_limited", interleaved_read)
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh")
    assert out.status_code == 409
    with client.app.state.session_factory() as s:
        assert s.get(Lyrics, track["id"]) is None


def test_reset_during_first_refresh_does_not_recreate_a_deleted_cache(client, fake, alice, tmp_path, monkeypatch):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    url = f"/api/tracks/{track['id']}/lyrics"
    original_read = DriveClient.read_range
    reset = False

    def interleaved_read(remote, *args):
        nonlocal reset
        data = original_read(remote, *args)
        if not reset:
            reset = True
            client.app.state.lyrics.reset(alice["id"], track["id"], client.cookies.get("nezzen_session"))
        return data

    monkeypatch.setattr(DriveClient, "read_range", interleaved_read)
    out = client.post(url + "/refresh")
    assert reset and out.status_code == 200 and out.json()["status"] == "not_loaded"
    with client.app.state.session_factory() as s:
        assert s.get(Lyrics, track["id"]) is None


def test_refresh_errors_preserve_cached_content_and_hide_raw_provider_errors(client, fake, alice, tmp_path):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    url = f"/api/tracks/{track['id']}/lyrics"
    original = client.post(url + "/refresh").json()
    fake.faults = [Fault(500, reason="secret-do-not-expose", path_contains="/files/audio") for _ in range(10)]
    out = client.post(url + "/refresh")
    assert out.status_code == 200 and out.json()["status"] == "error"
    assert out.json()["content"] == original["content"]
    assert out.json()["error"] and "secret-do-not-expose" not in out.text
    assert client.get(url).json()["content"] == original["content"]


@pytest.mark.parametrize("case", ["range_ignored", "invalid_audio", "invalid_lrc", "oversized_lrc", "duplicate_lrc", "listing_limit"])
def test_incomplete_or_invalid_sources_are_errors_and_never_none(client, fake, alice, case):
    track = library(client, fake, af.CORRUPT if case == "invalid_audio" else None)
    if case == "range_ignored":
        fake.ignore_range.add("audio")
    elif case == "invalid_lrc":
        sidecar(fake, "[00:99.00]Roto")
    elif case == "oversized_lrc":
        sidecar(fake, "x" * (128 * 1024 + 1))
    elif case == "duplicate_lrc":
        sidecar(fake)
        sidecar(fake, fid="duplicate", name="CANCIÓN.lrc")
    elif case == "listing_limit":
        for i in range(2001):
            fake.add_file(f"text-{i}", f"Nota-{i:04d}.txt", "M", mime="text/plain")
    out = client.post(f"/api/tracks/{track['id']}/lyrics/refresh")
    assert out.status_code == 200 and out.json()["status"] == "error" and out.json()["error"]
    assert all(r.headers.get("Range") for r in fake.media_requests() if "/audio" in r.url.path)
    if case in ("oversized_lrc", "duplicate_lrc"):
        assert all("/lrc" not in r.url.path for r in fake.media_requests())


def test_lyrics_are_scoped_by_account_and_mutations_require_csrf(client, fake, alice):
    track = library(client, fake)
    url = f"/api/tracks/{track['id']}/lyrics"
    client.headers.pop("X-Nezzen-CSRF")
    assert client.put(url, json={"content": "Forbidden"}).status_code == 403
    client.headers["X-Nezzen-CSRF"] = "1"
    assert client.put(url, json={"content": "Alice"}).status_code == 200
    client.cookies.clear()
    login(client, fake, "bob")
    before = len(fake.drive_calls())
    for method, suffix, body in (("get", "", None), ("post", "/refresh", None), ("put", "", {"content": "Bob"}),
                                 ("patch", "", {"offset_ms": 0}), ("delete", "", None)):
        response = getattr(client, method)(url + suffix, **({"json": body} if body is not None else {}))
        assert response.status_code == 404, method
    assert len(fake.drive_calls()) == before


@pytest.mark.parametrize("change", ["manual", "offset", "reset", "logout", "delete_track", "delete_account", "file_changed"])
def test_refresh_revalidates_concurrent_local_changes(client, fake, alice, tmp_path, monkeypatch, change):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    url = f"/api/tracks/{track['id']}/lyrics"
    assert client.post(url + "/refresh").json()["source"] == "embedded"
    original_read = DriveClient.read_range
    changed = False

    def interleaved_read(remote, *args):
        nonlocal changed
        data = original_read(remote, *args)
        if not changed:
            changed = True
            with client.app.state.session_factory.begin() as s:
                row = s.get(Lyrics, track["id"])
                if change == "manual":
                    row.source, row.content, row.synced = "manual", "Corrección concurrente", False
                elif change == "offset":
                    row.offset_ms = 321
                elif change == "reset":
                    s.delete(row)
                elif change == "logout":
                    s.execute(delete(AuthSession).where(AuthSession.account_id == alice["id"]))
                elif change == "delete_track":
                    s.delete(s.get(Track, track["id"]))
                elif change == "delete_account":
                    delete_account_data(s, s.get(Account, alice["id"]), client.app.state.token_store)
                else:
                    s.get(Track, track["id"]).md5_checksum = "changed-during-refresh"
        return data

    monkeypatch.setattr(DriveClient, "read_range", interleaved_read)
    out = client.post(url + "/refresh")
    assert changed
    if change in ("logout", "delete_track", "delete_account", "file_changed"):
        assert out.status_code == {"logout": 401, "delete_track": 404, "delete_account": 401, "file_changed": 409}[change]
    elif change == "reset":
        assert out.status_code == 200 and out.json()["status"] == "not_loaded"
    elif change == "manual":
        assert out.json()["source"] == "manual" and out.json()["content"] == "Corrección concurrente"
    else:
        assert out.json()["offset_ms"] == 321


def test_account_deletion_removes_lyrics(client, fake, alice):
    track = library(client, fake)
    assert client.put(f"/api/tracks/{track['id']}/lyrics", json={"content": "Local"}).status_code == 200
    assert client.delete("/api/auth/account", params={"confirm": True}).status_code == 200
    with client.app.state.session_factory() as s:
        assert s.get(Lyrics, track["id"]) is None
