"""Favoritos, playlists, estadísticas e importación de Musicolet."""
from datetime import UTC, datetime

from app.models import MusicFolder, Track
from app.services.text import build_search_text
from tests.conftest import login


def seed(client, fake):
    account = login(client, fake, "collections")
    with client.app.state.session_factory.begin() as s:
        folder = MusicFolder(account_id=account["id"], external_id="folder", name="Music", path="Music", source="google_drive")
        s.add(folder)
        s.flush()
        track = Track(id="track-1", account_id=account["id"], folder_id=folder.id, external_id="file-1", path="Music/Likey.mp3",
                      filename="Likey.mp3", extension="mp3", title="Likey", artist="TWICE", album="Twicetagram",
                      title_from_tags=True, availability="available", enrichment_state="enriched",
                      search_text=build_search_text("Likey", "TWICE", "Twicetagram", "Likey.mp3"))
    return account, track.id


def test_favorite_toggle_is_account_scoped(client, fake):
    account, track_id = seed(client, fake)
    added = client.put(f"/api/collections/tracks/{track_id}/favorite", json={"favorite": True})
    assert added.status_code == 200
    assert added.json() == {"track_id": track_id, "favorite": True}
    assert client.get("/api/collections/favorites").json()["total"] == 1
    removed = client.put(f"/api/collections/tracks/{track_id}/favorite", json={"favorite": False})
    assert removed.status_code == 200
    assert client.get("/api/collections/favorites").json()["total"] == 0


def test_import_preview_and_apply_matches_by_metadata(client, fake):
    _account, track_id = seed(client, fake)
    payload = {"playlists": [{"name": "KPOP", "tracks": [{"title": "LIKEY", "artist": "twice", "album": "Twicetagram", "position": 0}]}],
               "favorites": [{"title": "Likey", "artist": "TWICE", "album": "Twicetagram"}],
               "stats": [{"title": "Likey", "artist": "TWICE", "album": "Twicetagram", "play_count": 42}]}
    preview = client.post("/api/collections/import/preview", json=payload)
    assert preview.status_code == 200
    assert preview.json()["matched"] == 3
    applied = client.post("/api/collections/import/apply", json={"confirmed": True, **payload})
    assert applied.status_code == 200
    assert applied.json()["favorites_added"] == 1
    assert applied.json()["tracks_updated"] == 1
    assert client.get("/api/collections/favorites").json()["items"][0]["id"] == track_id
    assert client.get("/api/collections/most-played").json()["items"][0]["play_count"] == 42
