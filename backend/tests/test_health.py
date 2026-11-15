import os

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def test_health_ok_and_new_database(client, settings):
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["schema_revision"] == "0005"
    assert body["tracks"] == 0 and body["folders"] == 0
    assert body["oauth_available"] is True and body["authenticated"] is False
    assert "database_path" not in body  # no se exponen rutas internas
    assert settings.database_path.name == "nezzen_v2.db" and settings.database_path.exists()


def test_default_settings_are_safe(monkeypatch):
    for k in [k for k in os.environ if k.startswith("NEZZEN_GOOGLE_")]:
        monkeypatch.delenv(k)  # el contenedor de desarrollo puede cargar un .env real
    s = Settings()
    assert s.database_path.name != "library.db"
    assert "NezzenMusic" not in s.data_dir.name or s.data_dir.name.endswith("V2")
    assert s.allowed_hosts == ["127.0.0.1", "localhost", "backend"]
    assert not s.developer_configured


def test_rejects_foreign_host_header(client):
    """Defensa contra DNS rebinding: Host distinto de loopback → 400."""
    assert client.get("/api/health", headers={"Host": "evil.example"}).status_code == 400
    assert client.get("/api/health", headers={"Host": "127.0.0.1:5173"}).status_code == 200


def test_cors_allows_only_local_dev_origin(client):
    ok = client.options("/api/health", headers={"Origin": "http://127.0.0.1:5173", "Access-Control-Request-Method": "GET"})
    assert ok.headers.get("access-control-allow-origin") == "http://127.0.0.1:5173"
    bad = client.options("/api/health", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"})
    assert "access-control-allow-origin" not in bad.headers


def test_serves_built_frontend_without_shadowing_api(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>nezzen</html>")
    s = Settings(data_dir=tmp_path / "d", frontend_dist=dist, allowed_hosts=["testserver"])
    with TestClient(create_app(s)) as c:
        assert "nezzen" in c.get("/").text
        assert "nezzen" in c.get("/albums").text
        assert c.get("/api/health").json()["status"] == "ok"
        assert c.get("/api/nope").status_code == 404
        assert "nezzen" in c.get("/../../etc/passwd").text  # nunca sirve fuera de dist


def test_database_and_session_persist_across_restarts(settings, fake):
    import httpx

    from tests.conftest import CSRF, login

    app = create_app(settings, transport=httpx.MockTransport(fake.handler))
    with TestClient(app, headers=CSRF) as c:
        login(c, fake)
        assert c.put("/api/preferences/library.table", json={"value": {"a": 1}}).status_code == 200
        cookie = c.cookies.get("nezzen_session")
    with TestClient(create_app(settings, transport=httpx.MockTransport(fake.handler)), headers=CSRF) as c:
        c.cookies.set("nezzen_session", cookie)
        assert c.get("/api/preferences/library.table").json()["value"] == {"a": 1}


def test_legacy_run_py_still_rejects_non_loopback(monkeypatch):
    """run.py (legado Entrega A, fuera de Docker) solo escucha en loopback."""
    import runpy

    import pytest

    from app.core.config import get_settings

    monkeypatch.setenv("NEZZEN_HOST", "0.0.0.0")
    get_settings.cache_clear()
    try:
        with pytest.raises(SystemExit):
            runpy.run_path("run.py", run_name="__main__")
    finally:
        get_settings.cache_clear()
