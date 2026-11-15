"""Orden, paginación, filtros, estadísticas, preferencias y streaming."""
import uuid
from datetime import UTC, datetime

import pytest

from app.models import MusicFolder, Track
from app.services.text import build_search_text
from tests.conftest import login


@pytest.fixture(autouse=True)
def alice(client, fake):
    return login(client, fake, "alice")


def seed(client):
    rows = [
        # title, artist, album, genre, duration_ms, modified, ext, availability, enrichment
        ("Canción del mar", "Ána", "Olas", "Pop", 200_000, datetime(2026, 1, 5, tzinfo=UTC), "mp3", "available", "pending"),
        ("zeta", "Bob", "B-sides", "Rock", 90_000, datetime(2026, 3, 1, tzinfo=UTC), "flac", "available", "enriched"),
        ("Alpha", None, None, None, None, datetime(2025, 12, 31, tzinfo=UTC), "wav", "missing", "pending"),
        ("100% real_mix", "Bob", "B-sides", "Rock", 1_000_000, None, "mp3", "available", "error"),
        ("Borrada", "X", None, None, 10_000, datetime(2026, 2, 1, tzinfo=UTC), "ogg", "deleted", "pending"),
    ]
    with client.app.state.session_factory.begin() as s:
        acc = client.get("/api/auth/session").json()["account"]["id"]
        f = MusicFolder(account_id=acc, external_id="F", name="Música", path="Mi unidad/Música", source="google_drive")
        s.add(f)
        s.flush()
        for i, (title, artist, album, genre, dur, mod, ext, av, en) in enumerate(rows):
            fn = f"{title}.{ext}"
            s.add(Track(id=f"t{i}", account_id=acc, folder_id=f.id, external_id=f"ext{i}", path=f"Música/{fn}", filename=fn, extension=ext,
                        title=title, artist=artist, album=album, genre=genre, duration_ms=dur, modified_utc=mod,
                        size_bytes=1000 * (i + 1), availability=av, enrichment_state=en, title_from_tags=(en == "enriched"),
                        search_text=build_search_text(title, artist, album, fn)))
    return f


def titles(client, **params):
    return [t["title"] for t in client.get("/api/tracks", params=params).json()["items"]]


def test_default_sort_is_modified_desc_nulls_last_hides_deleted(client):
    seed(client)
    assert titles(client) == ["zeta", "Canción del mar", "Alpha", "100% real_mix"]


def test_sort_by_date_ascending_is_real_date_order(client):
    seed(client)
    assert titles(client, sort="modified_utc", order="asc") == ["Alpha", "Canción del mar", "zeta", "100% real_mix"]


def test_sort_by_duration_is_numeric(client):
    seed(client)
    assert titles(client, sort="duration_ms", order="asc") == ["zeta", "Canción del mar", "100% real_mix", "Alpha"]
    assert titles(client, sort="duration_ms", order="desc")[0] == "100% real_mix"


def test_sort_by_title_is_case_insensitive(client):
    seed(client)
    assert titles(client, sort="title", order="asc") == ["100% real_mix", "Alpha", "Canción del mar", "zeta"]


def test_pagination(client):
    seed(client)
    p1 = client.get("/api/tracks", params={"limit": 2, "offset": 0, "sort": "title", "order": "asc"}).json()
    p2 = client.get("/api/tracks", params={"limit": 2, "offset": 2, "sort": "title", "order": "asc"}).json()
    assert p1["total"] == p2["total"] == 4
    assert [t["title"] for t in p1["items"] + p2["items"]] == ["100% real_mix", "Alpha", "Canción del mar", "zeta"]


def test_search_is_accent_insensitive_and_matches_filename_artist(client):
    seed(client)
    assert titles(client, q="cancion") == ["Canción del mar"]
    assert titles(client, q="ANA") == ["Canción del mar"]
    assert titles(client, q="mar.mp3") == ["Canción del mar"]
    assert titles(client, q="bob sides", sort="title", order="asc") == ["100% real_mix", "zeta"]


def test_search_escapes_like_wildcards(client):
    seed(client)
    assert titles(client, q="%") == ["100% real_mix"]
    assert titles(client, q="_") == ["100% real_mix"]
    assert titles(client, q="'; DROP TABLE tracks; --") == []
    assert client.get("/api/tracks").json()["total"] == 4


def test_combined_filters(client):
    seed(client)
    assert titles(client, artist="bob", genre="rock", format="flac") == ["zeta"]
    assert titles(client, format=["mp3", "wav"], sort="title", order="asc") == ["100% real_mix", "Alpha", "Canción del mar"]
    assert titles(client, availability="missing") == ["Alpha"]
    assert titles(client, availability="deleted") == ["Borrada"]
    assert titles(client, metadata="error") == ["100% real_mix"]
    assert titles(client, duration_min=100, duration_max=300) == ["Canción del mar"]
    assert titles(client, modified_from="2026-01-01T00:00:00Z", modified_to="2026-02-15T00:00:00Z") == ["Canción del mar"]


@pytest.mark.parametrize("params", [{"sort": "path; drop"}, {"order": "sideways"}, {"limit": 501}, {"format": "exe"},
                                    {"availability": "gone"}, {"offset": -1}])
def test_invalid_params_rejected(client, params):
    assert client.get("/api/tracks", params=params).status_code == 422


def test_stats_and_filter_options(client):
    seed(client)
    st = client.get("/api/library/stats").json()
    assert st["total"] == 5 and st["visible"] == 4 and st["folders"] == 1
    assert st["total_duration_ms"] == 1_290_000
    assert {"value": "deleted", "count": 1} in st["by_availability"]
    opts = client.get("/api/library/filter-options").json()
    assert opts["artists"][0] == {"value": "Bob", "count": 2}
    assert {o["value"] for o in opts["formats"]} == {"mp3", "flac", "wav"}


def test_track_detail_and_404(client):
    seed(client)
    d = client.get("/api/tracks/t1").json()
    assert d["folder_name"] == "Música" and d["title_is_provisional"] is False
    assert client.get("/api/tracks/nope").status_code == 404


def test_preferences_whitelist_and_size(client):
    assert client.get("/api/preferences/library.table").json()["value"] is None
    v = {"columnOrder": ["title"], "sorting": [{"id": "modified_utc", "desc": True}]}
    assert client.put("/api/preferences/library.table", json={"value": v}).json()["value"] == v
    assert client.get("/api/preferences/library.table").json()["value"] == v
    assert client.put("/api/preferences/other.key", json={"value": "x"}).status_code == 422
    assert client.get("/api/preferences/other.key").status_code == 404
    assert client.put("/api/preferences/library.filters", json={"value": "x" * 40000}).status_code == 422


# --- streaming (contrato Entrega D) ---
def _stream_track(client, fake, availability="available"):
    data = bytes(range(256)) * 40
    fake.content["ext0"] = data
    fake.add_file("ext0", "a.mp3", "ROOT", size=len(data))
    acc = client.get("/api/auth/session").json()["account"]["id"]
    with client.app.state.session_factory.begin() as s:
        f = MusicFolder(account_id=acc, external_id="F", name="M", path="M")
        s.add(f)
        s.flush()
        s.add(Track(id="s1", account_id=acc, folder_id=f.id, external_id="ext0", path="M/a.mp3", filename="a.mp3", extension="mp3",
                    title="a", size_bytes=len(data), availability=availability))
    return data


def test_stream_range_206(client, fake):
    data = _stream_track(client, fake)
    r = client.get("/api/tracks/s1/stream", headers={"Range": "bytes=100-199"})
    assert r.status_code == 206 and r.content == data[100:200]
    assert r.headers["content-range"] == f"bytes 100-199/{len(data)}"
    assert r.headers["accept-ranges"] == "bytes" and r.headers["content-type"] == "audio/mpeg"
    assert "access-alice" not in str(r.headers) and "refresh-alice" not in str(r.headers)
    tail = client.get("/api/tracks/s1/stream", headers={"Range": "bytes=-10"})
    assert tail.status_code == 206 and tail.content == data[-10:]


def test_stream_errors(client, fake):
    data = _stream_track(client, fake)
    assert client.get("/api/tracks/s1/stream", headers={"Range": f"bytes={len(data)}-"}).status_code == 416
    assert client.get("/api/tracks/s1/stream", headers={"Range": "bytes=0-1,5-6"}).status_code == 416
    assert client.get("/api/tracks/zzz/stream").status_code == 404
    fake.valid_tokens = set()
    fake.refresh_valid = False
    assert client.get("/api/tracks/s1/stream", headers={"Range": "bytes=0-9"}).status_code == 401


def test_stream_unavailable_is_410(client, fake):
    _stream_track(client, fake, availability="trashed")
    assert client.get("/api/tracks/s1/stream").status_code == 410


def test_no_arbitrary_file_endpoints(client):
    for path in ("/api/files?path=/etc/passwd", "/api/tracks/../../etc/passwd", "/api/stream?path=/etc/passwd"):
        r = client.get(path)
        assert r.status_code in (404, 422) and "root:" not in r.text


def test_dates_are_returned_with_utc_offset_and_filters_convert_offsets(client):
    seed(client)
    t = client.get("/api/tracks/t1").json()
    assert t["modified_utc"].endswith("Z") or t["modified_utc"].endswith("+00:00")
    # 2026-02-28T19:00-05:00 == 2026-03-01T00:00Z → incluye "zeta" (2026-03-01T00:00Z)
    assert titles(client, modified_from="2026-02-28T19:00:00-05:00") == ["zeta"]
    assert client.get("/api/preferences/library.table").status_code == 200


def test_lyrics_filter_and_counts(client):
    from app.models import Lyrics

    seed(client)
    with client.app.state.session_factory.begin() as s:
        acc = client.get("/api/auth/session").json()["account"]["id"]
        s.add(Lyrics(track_id="t0", account_id=acc, source="manual", synced=True, content="[00:01.00]<00:01.00>Hola <00:01.50>mar"))
        s.add(Lyrics(track_id="t1", account_id=acc, source="manual", synced=True, content="[00:01.00]Línea <sin marca>"))
        s.add(Lyrics(track_id="t2", account_id=acc, source="manual", synced=False, content="Texto libre"))
        s.add(Lyrics(track_id="t3", account_id=acc, source="none", synced=False, content=None))
    assert titles(client, lyrics="enhanced") == ["Canción del mar"]
    assert titles(client, lyrics="synced") == ["zeta"]
    assert titles(client, lyrics=["enhanced", "plain"], sort="title", order="asc") == ["Alpha", "Canción del mar"]
    assert titles(client, lyrics="none") == ["100% real_mix"]
    opts = client.get("/api/library/filter-options").json()["lyrics"]
    assert opts == [{"value": k, "count": 1} for k in ("enhanced", "synced", "plain", "none")]
    assert client.get("/api/tracks", params={"lyrics": "karaoke"}).status_code == 422
