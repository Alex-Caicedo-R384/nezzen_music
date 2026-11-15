"""E1: búsqueda global, secuencia de IDs para la cola y localización en la tabla."""
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import text

from app.models import MusicFolder, Track
from app.services.text import build_search_text
from tests.conftest import login


def seed_many(client, n=3000, owner_account=None):
    acc = owner_account or client.get("/api/auth/session").json()["account"]["id"]
    with client.app.state.session_factory.begin() as s:
        f = MusicFolder(account_id=acc, external_id=f"F-{acc}", name="M", path="M")
        s.add(f)
        s.flush()
        base = datetime(2026, 1, 1, tzinfo=UTC)
        for i in range(n):
            title = "Rise Up" if i in (7, 1500, 2999) else ("Réquiem" if i == 42 else f"Pista {i:04d}")
            album, genre = ("Evolve", "Alternative") if i % 2 else ("Mareas", "Pop")
            s.add(Track(id=f"{acc[:4]}-{i:04d}", account_id=acc, folder_id=f.id, external_id=f"e{acc[:4]}{i}", path=f"M/{i}.mp3",
                        filename=f"{i:04d}.mp3", extension="mp3", title=title, artist="Banda" if i % 3 else "Otro",
                        album=album, genre=genre, disc_number=1 + (i % 4 == 0), track_number=(i % 12) + 1,
                        modified_utc=base + timedelta(minutes=i), availability="available",
                        search_text=build_search_text(title, "Banda", album, None, genre, f"{i:04d}.mp3")))
    return acc


@pytest.fixture
def alice(client, fake):
    return login(client, fake, "alice")


def test_global_search_finds_matches_beyond_the_visible_page(client, alice):
    acc = seed_many(client)
    r = client.get("/api/tracks/search", params={"q": "rise"}).json()
    assert r["total"] == 3 and {t["id"] for t in r["items"]} == {f"{acc[:4]}-0007", f"{acc[:4]}-1500", f"{acc[:4]}-2999"}
    # sin acentos ni mayúsculas, y también por género
    assert client.get("/api/tracks/search", params={"q": "REQUIEM"}).json()["total"] == 1
    assert client.get("/api/tracks/search", params={"q": "alternative"}).json()["total"] == 1500
    page2 = client.get("/api/tracks/search", params={"q": "pista", "offset": 30, "limit": 30}).json()
    assert page2["offset"] == 30 and len(page2["items"]) == 30 and page2["total"] == 2996


def test_search_ignores_and_never_changes_table_filters(client, alice):
    seed_many(client, 50)
    client.put("/api/preferences/library.filters", json={"value": {"q": "zzz", "formats": ["flac"]}})
    assert client.get("/api/tracks/search", params={"q": "rise"}).json()["total"] == 1
    assert client.get("/api/preferences/library.filters").json()["value"] == {"q": "zzz", "formats": ["flac"]}


def test_ordered_ids_match_table_order_and_filters(client, alice):
    acc = seed_many(client, 300)
    ids = client.get("/api/tracks/ids", params={"sort": "modified_utc", "order": "desc"}).json()
    assert ids["total"] == 300 and not ids["truncated"]
    assert ids["ids"][0] == f"{acc[:4]}-0299" and ids["ids"][-1] == f"{acc[:4]}-0000"
    paged = [t["id"] for off in (0, 200) for t in client.get("/api/tracks", params={"sort": "modified_utc", "order": "desc", "offset": off, "limit": 200}).json()["items"]]
    assert paged == ids["ids"]  # mismo orden que la tabla paginada
    only = client.get("/api/tracks/ids", params={"album": "Evolve", "sort": "album_order", "order": "asc"}).json()
    assert only["total"] == 150
    rows = {t["id"]: t for t in client.get("/api/tracks", params={"album": "Evolve", "limit": 500}).json()["items"]}
    keys = [(rows[i]["disc_number"], rows[i]["track_number"]) for i in only["ids"]]
    assert keys == sorted(keys)  # álbum: disco y pista


def test_ordered_ids_report_full_total_when_queue_limit_is_exceeded(client, alice, monkeypatch):
    from app.api import tracks

    acc = seed_many(client, 6)
    monkeypatch.setattr(tracks, "MAX_IDS", 3)
    out = client.get("/api/tracks/ids", params={"sort": "modified_utc", "order": "desc"}).json()
    assert out == {"ids": [f"{acc[:4]}-0005", f"{acc[:4]}-0004", f"{acc[:4]}-0003"], "total": 6, "truncated": True}
    boundary = client.get("/api/tracks/ids", params={"album": "Evolve"}).json()
    assert len(boundary["ids"]) == boundary["total"] == 3 and not boundary["truncated"]


def test_position_locates_track_beyond_the_queue_id_limit(client, alice):
    # Generación íntegra en SQLite: 100 001 registros sintéticos, sin cargar la biblioteca
    # en Python ni depender de que la cola permita recibir todos esos IDs.
    with client.app.state.session_factory.begin() as s:
        folder = MusicFolder(account_id=alice["id"], external_id="large", name="Synthetic", path="Synthetic")
        s.add(folder)
        s.flush()
        s.execute(text("""
            WITH RECURSIVE numbers(n) AS (
                SELECT 0 UNION ALL SELECT n + 1 FROM numbers WHERE n < 100000
            )
            INSERT INTO tracks (id, account_id, folder_id, external_id, path, title)
            SELECT printf('synthetic-%06d', n), :account, :folder,
                   printf('external-%06d', n), printf('Synthetic/%06d.mp3', n), 'Synthetic'
            FROM numbers
        """), {"account": alice["id"], "folder": folder.id})
    out = client.get("/api/tracks/synthetic-100000/position", params={"sort": "title", "order": "asc"}).json()
    assert out == {"index": 100000, "total": 100001, "visible_without_filters": None}


@pytest.mark.parametrize("order, expected_index", [("asc", 0), ("desc", 1)])
def test_position_keeps_stable_ties_and_nulls_last(client, alice, order, expected_index):
    acc = seed_many(client, 3)
    with client.app.state.session_factory.begin() as s:
        for i, duration in enumerate([1000, None, 1000]):
            s.get(Track, f"{acc[:4]}-{i:04d}").duration_ms = duration
    params = {"sort": "duration_ms", "order": order}
    assert client.get(f"/api/tracks/{acc[:4]}-0000/position", params=params).json()["index"] == expected_index
    assert client.get(f"/api/tracks/{acc[:4]}-0001/position", params=params).json()["index"] == 2
    hidden = client.get(f"/api/tracks/{acc[:4]}-0001/position", params={**params, "album": "Mareas"}).json()
    assert hidden == {"index": None, "total": 2, "visible_without_filters": 2}


def test_position_locates_rows_thousands_below_and_reports_hidden_by_filters(client, alice):
    acc = seed_many(client)
    target = f"{acc[:4]}-0007"
    p = client.get(f"/api/tracks/{target}/position", params={"sort": "modified_utc", "order": "desc"}).json()
    assert p == {"index": 2992, "total": 3000, "visible_without_filters": None}
    hidden = client.get(f"/api/tracks/{target}/position", params={"sort": "modified_utc", "order": "desc", "album": "Mareas"}).json()
    assert hidden["index"] is None and hidden["visible_without_filters"] == 2992  # para revelarla sin filtros
    assert client.get("/api/tracks/nope/position").status_code == 404


def test_search_ids_and_position_are_isolated_between_accounts(client, fake, alice):
    acc = seed_many(client, 20)
    client.cookies.clear()
    login(client, fake, "bob")
    assert client.get("/api/tracks/search", params={"q": "rise"}).json()["total"] == 0
    assert client.get("/api/tracks/ids").json()["total"] == 0
    assert client.get(f"/api/tracks/{acc[:4]}-0007/position").status_code == 404


def test_queue_of_thousands_of_ids_fits_in_preferences(client, alice):
    acc = seed_many(client, 4500)
    ids = client.get("/api/tracks/ids").json()["ids"]
    assert len(ids) == 4500
    queue = {"source": {"kind": "library"}, "ids": ids, "manual": [], "index": 2000, "order": list(reversed(ids))}
    assert client.put("/api/preferences/player.queue", json={"value": queue}).status_code == 200
    assert len(client.get("/api/preferences/player.queue").json()["value"]["ids"]) == 4500
    assert acc
