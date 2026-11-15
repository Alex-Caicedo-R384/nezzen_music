"""Entrega C: enriquecimiento de metadatos y portadas con Drive simulado y audio sintético."""
import io
import time

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import create_app
from tests import audio_fixtures as af
from tests.conftest import CSRF, login, wait_sync


def wait_enrich(client, timeout=15.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get("/api/enrichment/current").json()
        if job and job["status"] != "running":
            return job
        time.sleep(0.02)
    raise AssertionError("el enriquecimiento no terminó")


def setup_lib(client, fake, files: dict[str, tuple[str, bytes]], folder="M", user="alice"):
    """files: id → (nombre, bytes). Registra la carpeta y sincroniza (sin descargar audio)."""
    fake.add_folder(folder, "Música", "ROOT" if user == "alice" else "BOBROOT", owner=user)
    for fid, (name, data) in files.items():
        fake.add_file(fid, name, folder, size=len(data), md5=f"md5-{fid}", owner=user)
        fake.content[fid] = data
    assert client.post("/api/folders", json={"external_id": folder}).status_code == 201
    wait_sync(client)
    return {t["filename"]: t for t in client.get("/api/tracks", params={"limit": 500}).json()["items"]}


def enrich(client, ids, **kw):
    r = client.post("/api/enrichment", json={"track_ids": ids, **kw})
    assert r.status_code == 202, r.text
    return wait_enrich(client)


@pytest.fixture
def alice(client, fake):
    return login(client, fake, "alice")


def test_sync_never_downloads_audio_and_nothing_enriches_automatically(client, fake, alice):
    setup_lib(client, fake, {"a": ("a.mp3", af.mp3())})
    assert fake.media_requests() == []
    assert client.get("/api/enrichment/current").json() is None


def test_mp3_id3_tags_and_cover(client, fake, alice):
    cover = af.png()
    data = af.mp3(cover=cover)
    t = setup_lib(client, fake, {"a": ("01 - pista.mp3", data)})["01 - pista.mp3"]
    assert t["title"] == "01 - pista" and t["title_is_provisional"]
    job = enrich(client, [t["id"]])
    assert job["status"] == "completed" and job["enriched"] == 1 and job["updated_ids"] == [t["id"]]
    assert 0 < job["bytes_read"] < len(data) / 2  # lectura parcial, no el archivo completo
    d = client.get(f"/api/tracks/{t['id']}").json()
    assert (d["title"], d["artist"], d["album"], d["album_artist"], d["genre"], d["year"]) == ("Título", "Artista", "Álbum", "Varios", "Rock", 1999)
    assert (d["track_number"], d["track_total"], d["disc_number"], d["disc_total"]) == (3, 12, 1, 2)
    assert d["bitrate_kbps"] == 128 and d["sample_rate_hz"] == 44100 and d["channels"] == 2 and d["codec"] == "mp3"
    assert d["duration_ms"] > 70_000 and d["enrichment_state"] == "enriched"
    assert d["title_is_provisional"] is False and d["provisional_title"] == "01 - pista"
    assert d["artwork_state"] == "present" and len(d["artwork_hash"]) == 64
    for size, px in (("thumb", 96), ("large", 640)):
        r = client.get(f"/api/tracks/{t['id']}/artwork", params={"size": size})
        assert r.status_code == 200 and r.headers["content-type"] == "image/webp"
        assert "immutable" in r.headers["cache-control"]
        img = Image.open(io.BytesIO(r.content))
        assert max(img.size) == px
    # la búsqueda encuentra ahora por etiquetas reales
    assert client.get("/api/tracks", params={"q": "artista"}).json()["total"] == 1


def test_flac_vorbis_comments_and_picture(client, fake, alice):
    data = af.flac({"title": "Canción", "artist": "Intérprete", "album": "Disco", "albumartist": "Banda", "date": "2001-05-01",
                    "genre": "Jazz", "tracknumber": "7", "tracktotal": "9", "discnumber": "2", "disctotal": "2"}, cover=af.jpeg())
    t = setup_lib(client, fake, {"f": ("x.flac", data)})["x.flac"]
    job = enrich(client, [t["id"]])
    assert job["enriched"] == 1 and job["bytes_read"] < len(data) / 10
    d = client.get(f"/api/tracks/{t['id']}").json()
    assert (d["title"], d["artist"], d["album"], d["album_artist"], d["year"], d["genre"]) == ("Canción", "Intérprete", "Disco", "Banda", 2001, "Jazz")
    assert (d["track_number"], d["track_total"], d["disc_number"], d["disc_total"]) == (7, 9, 2, 2)
    assert d["bits_per_sample"] == 16 and d["sample_rate_hz"] == 44100 and d["duration_ms"] == 10_000 and d["codec"] == "flac"
    assert d["artwork_state"] == "present"


def test_untagged_file_keeps_provisional_title_and_invents_nothing(client, fake, alice):
    t = setup_lib(client, fake, {"u": ("Mi grabación.mp3", af.mp3(tags=False))})["Mi grabación.mp3"]
    enrich(client, [t["id"]])
    d = client.get(f"/api/tracks/{t['id']}").json()
    assert d["enrichment_state"] == "enriched" and d["title"] == "Mi grabación" and d["title_is_provisional"]
    assert d["artist"] is None and d["album"] is None and d["genre"] is None and d["year"] is None
    assert d["artwork_state"] == "absent" and d["artwork_hash"] is None
    assert d["bitrate_kbps"] == 128  # los datos técnicos sí son reales
    assert client.get(f"/api/tracks/{t['id']}/artwork").status_code == 404


def test_wav_bit_depth(client, fake, alice):
    t = setup_lib(client, fake, {"w": ("tono.wav", af.wav(bits=24))})["tono.wav"]
    enrich(client, [t["id"]])
    d = client.get(f"/api/tracks/{t['id']}").json()
    assert d["bits_per_sample"] == 24 and d["sample_rate_hz"] == 48000 and d["channels"] == 2


def test_corrupt_file_is_error_and_job_continues(client, fake, alice):
    tr = setup_lib(client, fake, {"c": ("roto.mp3", af.CORRUPT), "ok": ("bien.mp3", af.mp3())})
    job = enrich(client, [tr["roto.mp3"]["id"], tr["bien.mp3"]["id"]])
    assert job["failed"] == 1 and job["enriched"] == 1
    assert job["errors"][0]["error"].startswith("No se pudieron leer las etiquetas")
    d = client.get(f"/api/tracks/{tr['roto.mp3']['id']}").json()
    assert d["enrichment_state"] == "error" and d["metadata_error"] and d["title"] == "roto"


def test_range_ignored_requires_authorization_without_full_download(client, fake, alice):
    data = af.mp3(cover=af.png(), frames=20000)  # ~8 MB
    t = setup_lib(client, fake, {"r": ("r.mp3", data)})["r.mp3"]
    fake.ignore_range.add("r")
    job = enrich(client, [t["id"]])
    assert job["enriched"] == 0 and job["needs_authorization"][0]["id"] == t["id"]
    assert "Range" in job["needs_authorization"][0]["reason"]
    assert fake.media_bytes < len(data) / 4  # se cortó la conexión: no se descargó entero
    assert client.get(f"/api/tracks/{t['id']}").json()["enrichment_state"] == "needs_authorization"
    # autorización explícita → descarga completa (con tope) y metadatos reales
    job = enrich(client, [t["id"]], allow_large=True)
    assert job["enriched"] == 1 and job["bytes_read"] == len(data)
    assert client.get(f"/api/tracks/{t['id']}").json()["title"] == "Título"


def test_transfer_budget_and_full_download_limit(settings, fake):
    data = af.mp3(cover=af.jpeg(size=(3000, 3000)))
    s = settings.model_copy(update={"enrich_max_bytes_per_file": 64 * 1024, "enrich_max_full_download": len(data) // 2})
    with TestClient(create_app(s, transport=httpx.MockTransport(fake.handler), sleep=lambda _: None), headers=CSRF) as c:
        login(c, fake)
        t = setup_lib(c, fake, {"b": ("b.mp3", data)})["b.mp3"]
        job = enrich(c, [t["id"]])
        assert job["needs_authorization"] and "MiB" in job["needs_authorization"][0]["reason"]
        assert fake.media_bytes <= 64 * 1024 + 64 * 1024  # respeta el presupuesto (± un bloque)
        job = enrich(c, [t["id"]], allow_large=True)
        assert job["failed"] == 1 and "supera el límite" in job["errors"][0]["error"]


def test_cache_skips_unchanged_and_force_rereads(client, fake, alice):
    t = setup_lib(client, fake, {"a": ("a.mp3", af.mp3(cover=af.png()))})["a.mp3"]
    enrich(client, [t["id"]])
    n = len(fake.media_requests())
    job = enrich(client, [t["id"]])
    assert job["skipped"] == 1 and job["enriched"] == 0 and len(fake.media_requests()) == n
    job = enrich(client, [t["id"]], force=True)
    assert job["enriched"] == 1 and len(fake.media_requests()) > n


def test_changed_file_invalidates_metadata_and_artwork(client, fake, alice, settings):
    t = setup_lib(client, fake, {"a": ("a.mp3", af.mp3(title="Viejo", cover=af.png((255, 0, 0))))})["a.mp3"]
    enrich(client, [t["id"]])
    old = client.get(f"/api/tracks/{t['id']}").json()["artwork_hash"]
    new_data = af.mp3(title="Nuevo", cover=af.png((0, 255, 0)))
    fake.content["a"] = new_data
    fake.update("a", md5Checksum="md5-a2", size=str(len(new_data)))
    client.post("/api/scans", json={"mode": "incremental"})
    wait_sync(client)
    d = client.get(f"/api/tracks/{t['id']}").json()
    assert d["enrichment_state"] == "pending" and d["sync_state"] == "changed"
    assert d["title"] == "Viejo"  # se conservan los datos previos hasta re-enriquecer
    enrich(client, [t["id"]])
    d = client.get(f"/api/tracks/{t['id']}").json()
    assert d["title"] == "Nuevo" and d["artwork_hash"] != old
    art_dir = settings.cache_dir / "artwork" / alice["id"]
    names = {p.name.split("-")[0] for p in art_dir.glob("*/*.webp")}
    assert names == {d["artwork_hash"]}  # la portada huérfana se eliminó


def test_album_and_folder_scopes(client, fake, alice):
    tr = setup_lib(client, fake, {"1": ("1.mp3", af.mp3(album="X", track="1")), "2": ("2.mp3", af.mp3(album="X", track="2"))})
    job = client.post("/api/enrichment", json={"folder_parent_id": "M"}).json()
    assert job["total"] == 2
    wait_enrich(client)
    r = client.post("/api/enrichment", json={"album": {"album": "X"}, "force": True})
    assert r.status_code == 202 and r.json()["total"] == 2
    wait_enrich(client)
    assert {client.get(f"/api/tracks/{t['id']}").json()["track_number"] for t in tr.values()} == {1, 2}
    assert client.post("/api/enrichment", json={"track_ids": ["a"], "album": {"album": "X"}}).status_code == 422
    assert client.post("/api/enrichment", json={}).status_code == 422


def test_cancellation_stops_processing(settings, fake):
    s = settings.model_copy(update={"enrich_concurrency": 1})
    with TestClient(create_app(s, transport=httpx.MockTransport(fake.handler), sleep=lambda _: time.sleep(0.05)), headers=CSRF) as c:
        login(c, fake)
        files = {f"t{i}": (f"{i:02}.mp3", af.mp3(frames=200)) for i in range(25)}
        tr = setup_lib(c, fake, files)
        fake.faults = [__import__("tests.fake_drive", fromlist=["Fault"]).Fault(503, path_contains="alt=media") for _ in range(6)]
        c.post("/api/enrichment", json={"track_ids": [t["id"] for t in tr.values()]})
        assert c.post("/api/enrichment/current/cancel").status_code == 200
        job = wait_enrich(c)
        assert job["status"] == "cancelled" and job["done"] < 25


def test_permission_denied_marks_track_error(client, fake, alice):
    from tests.fake_drive import Fault

    t = setup_lib(client, fake, {"a": ("a.mp3", af.mp3())})["a.mp3"]
    fake.faults = [Fault(403, "insufficientFilePermissions", path_contains="alt=media")]
    job = enrich(client, [t["id"]])
    assert job["failed"] == 1 and "Sin permiso" in job["errors"][0]["error"]


def test_expired_token_is_refreshed_during_enrichment(client, fake, connect):
    connect(expired=True)
    t = setup_lib(client, fake, {"a": ("a.mp3", af.mp3())})["a.mp3"]
    assert enrich(client, [t["id"]])["enriched"] == 1


def test_revoked_authorization_aborts_without_touching_tracks(client, fake, alice):
    tr = setup_lib(client, fake, {"a": ("a.mp3", af.mp3()), "b": ("b.mp3", af.mp3())})
    fake.valid_tokens = set()
    fake.refresh_valid = False
    job = enrich(client, [t["id"] for t in tr.values()])
    assert job["status"] == "failed" and "Autorización" in job["message"]
    for t in tr.values():
        assert client.get(f"/api/tracks/{t['id']}").json()["enrichment_state"] == "pending"


def test_disconnected_drive_rejects_enrichment(client, fake, alice, settings):
    from app.services.drive.tokens import TokenStore

    t = setup_lib(client, fake, {"a": ("a.mp3", af.mp3())})["a.mp3"]
    TokenStore(settings.secrets_path).clear(alice["id"])
    r = client.post("/api/enrichment", json={"track_ids": [t["id"]]})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "drive_auth_required"


def test_enrichment_and_artwork_are_isolated_between_accounts(app, fake):
    with TestClient(app, headers=CSRF) as alice, TestClient(app, headers=CSRF) as bob:
        login(alice, fake, "alice")
        t = setup_lib(alice, fake, {"a": ("a.mp3", af.mp3(cover=af.png()))})["a.mp3"]
        enrich(alice, [t["id"]])
        login(bob, fake, "bob")
        assert bob.post("/api/enrichment", json={"track_ids": [t["id"]]}).status_code == 404
        assert bob.get(f"/api/tracks/{t['id']}/artwork").status_code == 404
        assert bob.get("/api/enrichment/current").json() is None
        assert alice.get(f"/api/tracks/{t['id']}/artwork").status_code == 200


def test_delete_account_removes_artwork_cache(client, fake, alice, settings):
    t = setup_lib(client, fake, {"a": ("a.mp3", af.mp3(cover=af.png()))})["a.mp3"]
    enrich(client, [t["id"]])
    art_dir = settings.cache_dir / "artwork" / alice["id"]
    assert any(art_dir.glob("*/*.webp"))
    client.delete("/api/auth/account", params={"confirm": True})
    assert not art_dir.exists()


def test_rename_after_enrichment_keeps_real_title(client, fake, alice):
    t = setup_lib(client, fake, {"a": ("a.mp3", af.mp3(title="Real"))})["a.mp3"]
    enrich(client, [t["id"]])
    fake.update("a", name="renombrado.mp3")
    client.post("/api/scans", json={"mode": "incremental"})
    wait_sync(client)
    d = client.get(f"/api/tracks/{t['id']}").json()
    assert d["filename"] == "renombrado.mp3" and d["title"] == "Real"


@pytest.mark.parametrize("title", ["Real", ""])
def test_rename_after_enrichment_keeps_filename_and_tags_searchable(client, fake, alice, title):
    t = setup_lib(client, fake, {"a": ("original-file.mp3", af.mp3(title=title))})["original-file.mp3"]
    enrich(client, [t["id"]])
    media_before = len(fake.media_requests())
    fake.update("a", name="renombrado.mp3")
    client.post("/api/scans", json={"mode": "incremental"})
    wait_sync(client)

    for query in ("renombrado.mp3", "artista", "album", "varios", "rock", title or "renombrado"):
        found = client.get("/api/tracks/search", params={"q": query}).json()
        assert [row["id"] for row in found["items"]] == [t["id"]], query
    assert client.get("/api/tracks/search", params={"q": "original-file.mp3"}).json()["total"] == 0
    assert len(fake.media_requests()) == media_before  # renombrar no exige descargar audio


def _noisy_jpeg(size=(700, 700)) -> bytes:
    import os

    img = Image.frombytes("RGB", size, os.urandom(size[0] * size[1] * 3))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=95)
    return buf.getvalue()


def test_flac_with_oversized_picture_gets_tags_and_cover_without_authorization(settings, fake):
    # Caso real: PICTURE de 8–14 MiB delante de los comentarios. Antes: needs_authorization;
    # después, etiquetas sin portada (artwork_state=error). Ahora la portada se lee con su
    # propio presupuesto acotado: solo ese bloque por rango, nunca el audio.
    cover = _noisy_jpeg()
    data = af.flac({"title": "Real", "artist": "Intérprete", "album": "Disco"}, cover=cover)
    s = settings.model_copy(update={"enrich_max_bytes_per_file": 128 * 1024})
    assert len(cover) > 128 * 1024
    with TestClient(create_app(s, transport=httpx.MockTransport(fake.handler), sleep=lambda _: None), headers=CSRF) as c:
        login(c, fake)
        t = setup_lib(c, fake, {"f": ("grande.flac", data)})["grande.flac"]
        job = enrich(c, [t["id"]])
        assert job["enriched"] == 1 and not job["needs_authorization"], job
        got = c.get(f"/api/tracks/{t['id']}").json()
        assert (got["title"], got["artist"], got["album"], got["codec"]) == ("Real", "Intérprete", "Disco", "flac")
        assert got["artwork_state"] == "present" and got["artwork_hash"]
        assert fake.media_bytes <= 128 * 1024 + len(cover) + 64 * 1024  # etiquetas + portada, no el archivo


def test_skipped_picture_never_erases_a_valid_cached_cover(settings, fake):
    cover = _noisy_jpeg()
    data = af.flac({"title": "Real"}, cover=cover)
    app = lambda st: TestClient(create_app(st, transport=httpx.MockTransport(fake.handler), sleep=lambda _: None), headers=CSRF)  # noqa: E731
    with app(settings) as c:
        login(c, fake)
        t = setup_lib(c, fake, {"f": ("c.flac", data)})["c.flac"]
        enrich(c, [t["id"]])
        first = c.get(f"/api/tracks/{t['id']}").json()
        assert first["artwork_state"] == "present" and first["artwork_hash"]
    with app(settings.model_copy(update={"enrich_max_bytes_per_file": 128 * 1024})) as c:
        login(c, fake)
        job = enrich(c, [t["id"]], force=True)
        assert job["enriched"] == 1
        again = c.get(f"/api/tracks/{t['id']}").json()
        assert again["title"] == "Real" and again["artwork_hash"] == first["artwork_hash"] and again["artwork_state"] == "present"


def test_artwork_xl_falls_back_to_large_and_is_regenerated(settings, fake):
    import time as _t
    cover = _noisy_jpeg()
    data = af.flac({"title": "Alta"}, cover=cover)
    with TestClient(create_app(settings, transport=httpx.MockTransport(fake.handler), sleep=lambda _: None), headers=CSRF) as c:
        login(c, fake)
        t = setup_lib(c, fake, {"f": ("a.flac", data)})["a.flac"]
        enrich(c, [t["id"]])
        got = c.get(f"/api/tracks/{t['id']}").json()
        cache = c.app.state.artwork
        acc = c.get("/api/auth/session").json()["account"]["id"]
        cache.path(acc, got["artwork_hash"], "xl").unlink()  # portada leída antes de existir «xl»
        r = c.get(f"/api/tracks/{t['id']}/artwork", params={"size": "xl"})
        assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
        for _ in range(50):
            if cache.path(acc, got["artwork_hash"], "xl").is_file():
                break
            _t.sleep(0.05)
        r2 = c.get(f"/api/tracks/{t['id']}/artwork", params={"size": "xl"})
        assert r2.status_code == 200 and "immutable" in r2.headers["cache-control"]
        assert c.get(f"/api/tracks/{t['id']}").json()["artwork_hash"] == got["artwork_hash"]  # sin tocar la canción
