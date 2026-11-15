import socket

import pytest


def test_local_settings_pin_loopback_and_preserve_data(tmp_path, monkeypatch):
    from app.local.config import local_settings

    monkeypatch.setenv("NEZZEN_HOST", "0.0.0.0")
    monkeypatch.setenv("NEZZEN_FRONTEND_URL", "https://example.com")
    monkeypatch.setenv("NEZZEN_FRONTEND_DIST", str(tmp_path))
    (tmp_path / "settings.env").write_text('NEZZEN_GOOGLE_CLIENT_ID=example\n', encoding="utf-8")
    cfg = local_settings(tmp_path)
    assert cfg.host == "127.0.0.1"
    assert cfg.frontend_url == "http://127.0.0.1:8765"
    assert cfg.oauth_redirect_uri == cfg.frontend_url + "/api/auth/google/callback"
    assert cfg.data_dir == tmp_path
    assert cfg.google_client_id == "example"
    assert cfg.enrich_auto is True  # automático salvo desactivación explícita
    (tmp_path / "settings.env").write_text("NEZZEN_ENRICH_AUTO=false\n", encoding="utf-8")
    assert local_settings(tmp_path).enrich_auto is False
    assert cfg.cors_origins == [cfg.frontend_url]
    assert cfg.allowed_hosts == ["127.0.0.1"]
    assert cfg.frontend_dist != tmp_path


def test_local_config_accepts_windows_utf8_bom(tmp_path):
    from app.local.config import local_settings

    (tmp_path / "settings.env").write_text("NEZZEN_GOOGLE_CLIENT_ID=windows-client\n", encoding="utf-8-sig")
    assert local_settings(tmp_path).google_client_id == "windows-client"


def test_instance_lock_excludes_second_and_releases(tmp_path):
    from app.local.runtime import InstanceLock

    with InstanceLock(tmp_path / "instance.lock") as first:
        assert first.acquired
        with InstanceLock(tmp_path / "instance.lock") as second:
            assert not second.acquired
    with InstanceLock(tmp_path / "instance.lock") as third:
        assert third.acquired


def test_runtime_serves_spa_and_closes_socket(settings, tmp_path):
    from app.local.runtime import LocalServer

    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>Nezzen synthetic</html>")
    settings.frontend_dist = dist
    settings.port = 0
    import httpx
    with LocalServer(settings) as server:
        url = server.url
        with httpx.Client(trust_env=False) as client:
            assert client.get(url + "/").text == "<html>Nezzen synthetic</html>"
            assert client.get(url + "/api/health").json()["sync_running"] is False
            assert client.get(url + "/api/unknown").status_code == 404
    with socket.socket() as probe:
        assert probe.connect_ex(("127.0.0.1", int(url.rsplit(":", 1)[1]))) != 0


def test_runtime_refuses_missing_build_before_database(settings):
    from app.local.runtime import LocalServer

    with pytest.raises(FileNotFoundError):
        with LocalServer(settings):
            pass
    assert not settings.database_path.exists()


def test_disabled_enrichment_does_not_enumerate_catalog(app, client, connect, monkeypatch):
    account = connect()
    def forbidden(*args, **kwargs):
        raise AssertionError("No enumerar catálogo con enriquecimiento global desactivado")
    monkeypatch.setattr(app.state.auto_enrich, "_eligible", forbidden)
    app.state.auto_enrich.ensure_seeded(account["id"])
    assert app.state.auto_enrich.seed(account["id"]) == 0
    assert app.state.auto_enrich.prioritize(account["id"], ["synthetic"], "high", visible=True) == 0


def test_runtime_port_conflict_does_not_touch_database(settings, tmp_path):
    from app.local.runtime import LocalServer

    (tmp_path / "index.html").write_text("test")
    (tmp_path / "assets").mkdir()
    settings.frontend_dist = tmp_path
    with socket.socket() as occupied:
        occupied.bind(("127.0.0.1", 0))
        occupied.listen()
        settings.port = occupied.getsockname()[1]
        with pytest.raises(OSError):
            with LocalServer(settings):
                pass
    assert not settings.database_path.exists()


def test_tray_open_and_exit_own_the_backend(settings, tmp_path, monkeypatch):
    import sys
    from types import SimpleNamespace
    from app.local import desktop

    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("synthetic")
    settings.frontend_dist = tmp_path
    settings.port = 0
    monkeypatch.setattr(desktop, "local_settings", lambda: settings)
    opened = []
    monkeypatch.setattr(desktop.webbrowser, "open", opened.append)

    class Icon:
        def __init__(self, name, image, title, menu):
            self.menu = menu
            self.stopped = False
        def run(self, setup):
            setup(self)
            assert self.visible
            assert [m[0] for m in self.menu] == ["Abrir", "Salir"]
            self.menu[0][1](self, None)
            self.menu[1][1](self, None)
            assert self.stopped
        def stop(self):
            self.stopped = True

    monkeypatch.setitem(sys.modules, "pystray", SimpleNamespace(
        Icon=Icon, Menu=lambda *items: items,
        MenuItem=lambda title, callback, **kw: (title, callback)))
    desktop.run()
    assert len(opened) == 2 and opened[0] == opened[1]
    with socket.socket() as probe:
        assert probe.connect_ex(("127.0.0.1", int(opened[0].rsplit(":", 1)[1]))) != 0


@pytest.mark.filterwarnings("error::pytest.PytestUnhandledThreadExceptionWarning")
def test_bad_database_startup_releases_port_and_preserves_original(settings, tmp_path):
    from app.local.runtime import LocalServer

    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("synthetic")
    settings.frontend_dist = tmp_path
    settings.port = 0
    settings.data_dir.mkdir()
    settings.database_path.write_bytes(b"synthetic corrupt database")
    runtime = LocalServer(settings)
    with pytest.raises(RuntimeError):
        with runtime:
            pass
    assert settings.database_path.read_bytes() == b"synthetic corrupt database"
    assert not runtime.thread.is_alive()
    with socket.socket() as probe:
        assert probe.connect_ex(("127.0.0.1", int(runtime.url.rsplit(":", 1)[1]))) != 0


def test_exit_interrupts_active_stream(settings, tmp_path):
    import asyncio
    import httpx
    from fastapi.responses import StreamingResponse
    from app.local.runtime import LocalServer

    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("synthetic")
    settings.frontend_dist = tmp_path
    settings.port = 0
    with LocalServer(settings) as runtime:
        app = runtime.server.config.app
        async def chunks():
            while True:
                yield b"synthetic-audio"
                await asyncio.sleep(0.05)
        @app.get("/api/qa-stream")
        def stream():
            return StreamingResponse(chunks(), media_type="application/octet-stream")
        app.router.routes.insert(0, app.router.routes.pop())
        with httpx.Client(trust_env=False, timeout=5) as client:
            with client.stream("GET", runtime.url + "/api/qa-stream") as response:
                iterator = response.iter_bytes()
                assert next(iterator) == b"synthetic-audio"
                assert not response.is_closed
                runtime.stop(timeout=8)
                assert not runtime.thread.is_alive()
