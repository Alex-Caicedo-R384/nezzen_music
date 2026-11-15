"""E5: agrupaciones de Álbumes, Artistas y Géneros, y valores de filtros paginados.

SQLite temporal con canciones sintéticas (nunca bibliotecas reales)."""
import time
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import insert

from app.models import MusicFolder, Track
from app.services.text import build_search_text
from tests.conftest import CSRF, login


@pytest.fixture(autouse=True)
def alice(client, fake):
    return login(client, fake, "alice")


def seed(client, rows, account=None):
    """rows: (title, artist, album_artist, album, genre, artwork_hash, availability)."""
    with client.app.state.session_factory.begin() as s:
        acc = account or client.get("/api/auth/session").json()["account"]["id"]
        f = MusicFolder(account_id=acc, external_id=f"F{uuid.uuid4().hex[:6]}", name="M", path="M", source="google_drive")
        s.add(f)
        s.flush()
        base = datetime(2026, 1, 1, tzinfo=UTC)
        for i, (title, artist, album_artist, album, genre, art, av) in enumerate(rows):
            fn = f"{title}.mp3"
            s.add(Track(id=f"{acc[:4]}-{f.id}-{i}", account_id=acc, folder_id=f.id, external_id=f"x{f.id}{i}", path=fn, filename=fn,
                        extension="mp3", title=title, artist=artist, album_artist=album_artist, album=album, genre=genre,
                        artwork_hash=art, year=2000 + i, duration_ms=60_000, size_bytes=1000, availability=av,
                        enrichment_state="enriched", added_utc=base + timedelta(minutes=i), modified_utc=base,
                        search_text=build_search_text(title, artist, album, fn)))


LIB = [
    ("a1", "Ana", None, "Greatest Hits", "Pop", "h-ana", "available"),
    ("a2", "Ana", None, "Greatest Hits", "Pop", None, "available"),
    ("b1", "Bob", None, "Greatest Hits", "Rock", "h-bob", "available"),       # mismo nombre, otro artista
    ("c1", "Feat X", "Carla", "Duetos", "Pop", None, "available"),             # manda el artista del álbum
    ("c2", "Carla", "Carla", "Duetos", "Pop", "h-carla", "available"),
    ("d1", "Dani", None, "ARIRANG", "K-pop", None, "available"),
    ("d2", "Dani", None, "Arirang", "K-pop", None, "available"),               # variante de mayúsculas: distinto
    ("e1", "Eva", None, "Solo una", "Indie", None, "available"),               # álbum de una canción: se conserva
    ("n1", "Ana", None, None, None, None, "available"),                        # sin álbum
    ("n2", "Bob", None, "", "Rock", None, "available"),                        # sin álbum (cadena vacía)
    ("n3", None, None, None, None, None, "available"),                         # sin álbum ni artista
    ("t1", "Ana", None, "Papelera", "Pop", None, "trashed"),                   # fuera de la vista
]


def albums(client, **p):
    return client.get("/api/library/albums", params={"limit": 200, **p}).json()


def test_album_identity_never_merges_by_superficial_matches(client):
    seed(client, LIB)
    page = albums(client)
    keys = [(a["album"], a["artist"], a["tracks"]) for a in page["items"]]
    assert ("Greatest Hits", "Ana", 2) in keys and ("Greatest Hits", "Bob", 1) in keys
    assert ("Duetos", "Carla", 2) in keys  # artista del álbum, no el de la pista
    assert ("ARIRANG", "Dani", 1) in keys and ("Arirang", "Dani", 1) in keys
    assert ("Solo una", "Eva", 1) in keys  # un álbum de una canción sigue siendo un álbum
    assert all(a["album"] != "Papelera" for a in page["items"])  # la papelera no aparece
    # «Sin álbum»: un único grupo con las tres canciones sin álbum, siempre al final.
    assert page["items"][-1] == {**page["items"][-1], "album": None, "artist": None, "tracks": 3}
    assert sum(1 for a in page["items"] if a["album"] is None) == 1
    # Greatest Hits ×2 (Ana, Bob), Duetos, ARIRANG, Arirang, Solo una y Sin álbum.
    assert page["total"] == len(page["items"]) == 7


def test_opening_a_group_lists_and_queues_exactly_its_tracks(client):
    seed(client, LIB)
    def ids(**p):
        return sorted(t["title"] for t in client.get("/api/tracks", params={"limit": 200, **p}).json()["items"])
    assert ids(album_key="Greatest Hits", album_artist_key="Ana") == ["a1", "a2"]
    assert ids(album_key="Greatest Hits", album_artist_key="Bob") == ["b1"]
    assert ids(album_key="Duetos", album_artist_key="Carla") == ["c1", "c2"]
    assert ids(album_key="Arirang", album_artist_key="Dani") == ["d2"]
    assert ids(album_key="") == ["n1", "n2", "n3"]
    assert ids(artist_key="") == ["n3"]
    assert ids(genre_key="K-pop") == ["d1", "d2"]
    # La cola usa el mismo filtro (IDs en el orden vigente).
    q = client.get("/api/tracks/ids", params={"album_key": "Greatest Hits", "album_artist_key": "Ana", "sort": "title", "order": "asc"}).json()
    assert q["total"] == 2 and len(q["ids"]) == 2


def test_covers_point_to_real_tracks_with_artwork(client):
    seed(client, LIB)
    page = albums(client)
    ana = next(a for a in page["items"] if a["album"] == "Greatest Hits" and a["artist"] == "Ana")
    assert ana["cover"]["hash"] == "h-ana" and ana["cover"]["track_id"].endswith("-0")
    assert next(a for a in page["items"] if a["album"] == "ARIRANG")["cover"] is None


def test_artists_and_genres(client):
    seed(client, LIB)
    artists = client.get("/api/library/artists", params={"limit": 200}).json()
    by = {a["artist"]: a for a in artists["items"]}
    assert by["Ana"]["tracks"] == 3 and by["Ana"]["albums"] == 1 and [c["hash"] for c in by["Ana"]["covers"]] == ["h-ana"]
    assert artists["items"][-1]["artist"] is None and artists["items"][-1]["tracks"] == 1  # desconocido al final
    assert "Feat X" in by  # no se separan ni fusionan artistas por heurísticas
    genres = client.get("/api/library/genres", params={"limit": 200}).json()
    g = {x["genre"]: x for x in genres["items"]}
    assert g["Pop"]["tracks"] == 4 and g["Pop"]["artists"] == 3 and genres["items"][-1]["genre"] is None


def test_paging_search_and_sorting(client):
    seed(client, LIB)
    first = albums(client, limit=3, offset=0)
    second = albums(client, limit=3, offset=3)
    assert first["total"] == second["total"] == 7
    assert not {(a["album"], a["artist"]) for a in first["items"]} & {(a["album"], a["artist"]) for a in second["items"]}
    assert [a["album"] for a in albums(client, q="greatest")["items"]] == ["Greatest Hits", "Greatest Hits"]
    assert albums(client, sort="tracks", order="desc")["items"][0]["tracks"] == 2
    assert client.get("/api/library/albums", params={"sort": "drop table"}).status_code == 422


def test_artist_covers_up_to_four_distinct(client):
    seed(client, [(f"s{i}", "Zoe", None, f"A{i}", None, f"h{i % 6}", "available") for i in range(10)])
    zoe = client.get("/api/library/artists").json()["items"][0]
    assert zoe["albums"] == 10 and len(zoe["covers"]) == 4 and len({c["hash"] for c in zoe["covers"]}) == 4


def test_filter_values_are_paginated_and_searchable_beyond_500(client):
    seed(client, [(f"t{i}", f"Artista {i:04d}", None, None, None, None, "available") for i in range(1200)])
    page = client.get("/api/library/values", params={"field": "artist", "limit": 200, "offset": 1000}).json()
    assert page["total"] == 1200 and len(page["items"]) == 200
    found = client.get("/api/library/values", params={"field": "artist", "q": "Artista 1199"}).json()
    assert [v["value"] for v in found["items"]] == ["Artista 1199"]
    assert client.get("/api/library/values", params={"field": "title"}).status_code == 422


def test_groups_are_isolated_between_accounts(app, fake):
    with TestClient(app, headers=CSRF) as a, TestClient(app, headers=CSRF) as b:
        login(a, fake, "alice")
        login(b, fake, "bob")
        seed(a, [("x", "Ana", None, "Solo de Alice", None, None, "available")])
        assert b.get("/api/library/albums").json()["total"] == 0
        assert b.get("/api/library/values", params={"field": "artist"}).json()["total"] == 0


def test_grouping_50k_tracks_is_fast(client):
    """Rendimiento: 50.000 canciones sintéticas, 5.000 álbumes y 2.000 artistas."""
    with client.app.state.session_factory.begin() as s:
        acc = client.get("/api/auth/session").json()["account"]["id"]
        f = MusicFolder(account_id=acc, external_id="BIG", name="M", path="M", source="google_drive")
        s.add(f)
        s.flush()
        base = datetime(2026, 1, 1, tzinfo=UTC)
        s.execute(insert(Track), [dict(
            id=f"big{i}", account_id=acc, folder_id=f.id, external_id=f"b{i}", path=f"b{i}.mp3", filename=f"b{i}.mp3",
            extension="mp3", title=f"Canción {i}", artist=f"Artista {(i % 5000) % 2000}", album=f"Álbum {i % 5000}",  # cada álbum, un solo artista
            genre=f"Género {i % 40}", artwork_hash=f"h{i % 5000}" if i % 3 else None, duration_ms=180_000, size_bytes=1,
            availability="available", enrichment_state="enriched", added_utc=base, modified_utc=base, search_text=f"cancion {i}",
        ) for i in range(50_000)])
    timings = {}
    for path, params in (("/api/library/albums", {"limit": 60}), ("/api/library/artists", {"limit": 60}),
                         ("/api/library/genres", {}), ("/api/library/values", {"field": "artist", "q": "Artista 19"})):
        t0 = time.perf_counter()
        r = client.get(path, params=params)
        timings[path] = time.perf_counter() - t0
        assert r.status_code == 200, r.text
    assert client.get("/api/library/albums").json()["total"] == 5000
    assert client.get("/api/library/artists").json()["total"] == 2000
    # Margen amplio para entornos lentos; en la práctica son decenas de milisegundos.
    print("tiempos 50k:", {k: f"{v * 1000:.0f} ms" for k, v in timings.items()})
    assert max(timings.values()) < 2.0, timings
