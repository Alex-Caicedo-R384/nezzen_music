"""Preferencias de Cine en SQLite temporal y sesiones simuladas, sin música."""
from fastapi.testclient import TestClient

from tests.conftest import CSRF, login


def test_cinema_preferences_persist_across_sessions(app, fake):
    value = {"font": "serif", "fontSize": 52, "align": "center", "autoScroll": False,
             "showArtwork": False, "showNext": True, "highlight": 0.9,
             "lineSpacing": 1.8, "idleSeconds": 12}
    with TestClient(app, headers=CSRF) as client:
        login(client, fake, "alice")
        initial = client.get("/api/preferences/cinema.settings")
        assert initial.status_code == 200
        assert initial.json()["value"] is None
        response = client.put("/api/preferences/cinema.settings", json={"value": value})
        assert response.status_code == 200
        assert response.json()["value"] == value
    with TestClient(app, headers=CSRF) as client:
        login(client, fake, "alice")
        assert client.get("/api/preferences/cinema.settings").json()["value"] == value


def test_cinema_preferences_are_isolated_and_bounded(app, fake):
    with TestClient(app, headers=CSRF) as alice, TestClient(app, headers=CSRF) as bob:
        login(alice, fake, "alice")
        login(bob, fake, "bob")
        assert alice.put("/api/preferences/cinema.settings", json={"value": {"fontSize": 56}}).status_code == 200
        assert bob.get("/api/preferences/cinema.settings").json()["value"] is None
        assert bob.put("/api/preferences/cinema.settings", json={"value": {"fontSize": 32}}).status_code == 200
        assert alice.get("/api/preferences/cinema.settings").json()["value"] == {"fontSize": 56}
        assert alice.put("/api/preferences/cinema.settings", json={"value": "x" * 40000}).status_code == 422
        assert alice.get("/api/preferences/cinema.settings").json()["value"] == {"fontSize": 56}
