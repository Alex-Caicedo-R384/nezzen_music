"""Posibles duplicados (solo lectura). SQLite temporal y canciones sintéticas."""
import uuid
from datetime import UTC, datetime

import pytest

from app.models import MusicFolder, Track
from app.services.library.duplicates import _norm_artist, _norm_title
from app.services.text import build_search_text
from tests.conftest import login


@pytest.fixture(autouse=True)
def alice(client, fake):
    return login(client, fake, "alice")


def seed(client, rows, account=None):
    """rows: (title, artist, duration_ms, md5, ext, bitrate, availability, from_tags)."""
    with client.app.state.session_factory.begin() as s:
        acc = account or client.get("/api/auth/session").json()["account"]["id"]
        f = MusicFolder(account_id=acc, external_id=f"F{uuid.uuid4().hex[:6]}", name="Música", path="Música", source="google_drive")
        s.add(f)
        s.flush()
        for i, (title, artist, dur, md5, ext, kbps, av, tags) in enumerate(rows):
            fn = f"{title}-{i}.{ext}"
            s.add(Track(id=f"{acc[:4]}-{f.id}-{i}", account_id=acc, folder_id=f.id, external_id=f"x{f.id}{i}", path=f"Música/{fn}", filename=fn,
                        extension=ext, title=title, artist=artist, duration_ms=dur, md5_checksum=md5, bitrate_kbps=kbps, size_bytes=1000,
                        availability=av, enrichment_state="enriched", title_from_tags=tags, modified_utc=datetime(2026, 1, 1, tzinfo=UTC),
                        search_text=build_search_text(title, artist, fn)))


LIB = [
    ("Luz", "Ana", 200_000, "aaa", "mp3", 320, "available", True),
    ("Luz", "Ana", 200_000, "aaa", "mp3", 320, "available", True),               # mismo archivo copiado
    ("Luz (Remastered 2020)", "Ana feat. Bob", 201_500, "bbb", "flac", 900, "available", True),  # probable
    ("Luz", "Ana", 260_000, "ccc", "mp3", 320, "available", True),               # otra versión: duración muy distinta
    ("Mar", "Ana", 180_000, "ddd", "mp3", 320, "available", True),
    ("Mar", "Bob", 180_000, "eee", "mp3", 320, "available", True),               # otro artista: no
    ("Noche", None, 150_000, "fff", "mp3", 320, "available", True),              # sin artista: no fiable
    ("Noche", None, 150_000, "ggg", "mp3", 320, "available", True),
    ("Pista 01", "Eva", 100_000, "hhh", "mp3", 320, "available", False),         # título del nombre de archivo: no
    ("Pista 01", "Eva", 100_000, "iii", "mp3", 320, "available", False),
    ("Luz", "Ana", 200_000, "aaa", "mp3", 320, "trashed", True),                 # en la papelera: fuera
]


def dup(client, kind):
    return client.get("/api/library/duplicates", params={"kind": kind}).json()


def test_exact_duplicates_are_same_md5_only(client):
    seed(client, LIB)
    r = dup(client, "exact")
    assert r["total"] == 1 and r["counts"]["exact"] == 1
    g = r["items"][0]
    assert g["kind"] == "exact" and len(g["tracks"]) == 2  # la de la papelera no cuenta
    assert {t["path"] for t in g["tracks"]} == {"Música/Luz-0.mp3", "Música/Luz-1.mp3"}
    assert all(t["folder_name"] == "Música" for t in g["tracks"])


def test_probable_duplicates_by_normalized_title_artist_and_close_duration(client):
    seed(client, LIB)
    r = dup(client, "probable")
    assert r["total"] == 1, r
    titles = sorted(t["title"] for t in r["items"][0]["tracks"])
    # Las dos copias idénticas + la remasterizada en FLAC (±1,5 s); no la de 260 s.
    assert titles == ["Luz", "Luz", "Luz (Remastered 2020)"]
    assert {t["extension"] for t in r["items"][0]["tracks"]} == {"mp3", "flac"}


def test_read_only_and_isolated_per_account(client, fake):
    seed(client, LIB)
    before = client.get("/api/tracks", params={"limit": 50}).json()["total"]
    dup(client, "exact"), dup(client, "probable")
    assert client.get("/api/tracks", params={"limit": 50}).json()["total"] == before
    login(client, fake, "bob")
    assert dup(client, "exact")["total"] == 0 and dup(client, "probable")["total"] == 0


def test_pagination_and_validation(client):
    seed(client, [(f"T{i}", "Ana", 100_000, f"m{i // 2}", "mp3", 320, "available", True) for i in range(10)])
    r = client.get("/api/library/duplicates", params={"kind": "exact", "limit": 2, "offset": 2}).json()
    assert r["total"] == 5 and len(r["items"]) == 2
    assert client.get("/api/library/duplicates", params={"kind": "otro"}).status_code == 422


def test_normalization():
    assert _norm_title("Luz (Remastered 2020)") == _norm_title("luz") == "luz"
    assert _norm_title("Canción [Live]") != _norm_title("Canción")  # versión en vivo: distinta
    assert _norm_title("Canción [Official Audio]") == "cancion"
    assert _norm_title("Song - Remastered 2011") == "song"
    assert _norm_artist("Ana feat. Bob") == _norm_artist("ANA") == "ana"


def test_dismissed_groups_stay_hidden_until_restored_or_changed(client):
    seed(client, LIB)
    g = dup(client, "probable")["items"][0]
    ids = [t["id"] for t in g["tracks"]]
    assert client.post("/api/library/duplicates/dismiss", json={"track_ids": ids}).status_code == 204
    r = dup(client, "probable")
    assert r["total"] == 0 and r["counts"]["dismissed"] == 1
    assert client.delete("/api/library/duplicates/dismissed").status_code == 204
    assert dup(client, "probable")["total"] == 1


def test_dismiss_validates_ownership_and_size(client, fake):
    seed(client, LIB)
    assert client.post("/api/library/duplicates/dismiss", json={"track_ids": ["x"]}).status_code == 422
    assert client.post("/api/library/duplicates/dismiss", json={"track_ids": ["no-1", "no-2"]}).status_code == 404


def test_version_markers_are_not_merged():
    assert _norm_title("Feel Special (Live)") != _norm_title("Feel Special")
    assert _norm_title("LIKEY (Japanese Version)") != _norm_title("LIKEY")
    assert _norm_title("I Don't Know Why (Acoustic)") != _norm_title("I Don't Know Why")
    assert _norm_title("Luz (Remastered 2020)") == _norm_title("Luz")
