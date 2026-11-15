"""Entrega D: streaming desde Drive con Range, cancelación y aislamiento.

Audio sintético (MP3/FLAC generados en las pruebas) y Drive simulado."""
import anyio
import pytest

from app.models import MusicFolder, Track
from tests import audio_fixtures as af
from tests.conftest import login
from tests.fake_drive import Fault


def add_track(client, fake, tid="s1", ext="mp3", data: bytes | None = None, owner="alice", file_id=None):
    data = data if data is not None else af.mp3(frames=4000)
    fid = file_id or f"ext-{tid}"
    fake.content[fid] = data
    fake.add_file(fid, f"{tid}.{ext}", "ROOT" if owner == "alice" else "BOBROOT", size=len(data), owner=owner)
    acc = client.get("/api/auth/session").json()["account"]["id"]
    with client.app.state.session_factory.begin() as s:
        f = MusicFolder(account_id=acc, external_id=f"F-{tid}", name="M", path="M")
        s.add(f)
        s.flush()
        s.add(Track(id=tid, account_id=acc, folder_id=f.id, external_id=fid, path=f"M/{tid}.{ext}", filename=f"{tid}.{ext}",
                    extension=ext, title=tid, size_bytes=len(data), availability="available"))
    return data


@pytest.fixture
def alice(client, fake):
    return login(client, fake, "alice")


def test_full_response_is_200_with_length_and_type(client, fake, alice):
    data = add_track(client, fake)
    r = client.get("/api/tracks/s1/stream")
    assert r.status_code == 200 and r.content == data
    assert r.headers["content-length"] == str(len(data)) and r.headers["content-type"] == "audio/mpeg"
    assert r.headers["accept-ranges"] == "bytes" and "no-store" in r.headers["cache-control"]


def test_seek_ranges_return_exact_bytes(client, fake, alice):
    data = add_track(client, fake)
    n = len(data)
    for header, expected, cr in [
        ("bytes=0-", data, f"bytes 0-{n - 1}/{n}"),  # lo que envían Chrome y Edge al empezar
        (f"bytes={n // 2}-", data[n // 2 :], f"bytes {n // 2}-{n - 1}/{n}"),  # seek a la mitad
        ("bytes=1000-1999", data[1000:2000], f"bytes 1000-1999/{n}"),
        (f"bytes=100-{n * 5}", data[100:], f"bytes 100-{n - 1}/{n}"),  # fin más allá del tamaño: se recorta
        ("bytes=-500", data[-500:], f"bytes {n - 500}-{n - 1}/{n}"),
    ]:
        r = client.get("/api/tracks/s1/stream", headers={"Range": header})
        assert r.status_code == 206, header
        assert r.content == expected, header
        assert r.headers["content-range"] == cr and r.headers["content-length"] == str(len(expected))


@pytest.mark.parametrize("header", ["bytes=999999999-", "bytes=10-5", "bytes=0-1,5-6", "items=0-10", "bytes=-0"])
def test_unsatisfiable_ranges_are_416(client, fake, alice, header):
    data = add_track(client, fake)
    r = client.get("/api/tracks/s1/stream", headers={"Range": header})
    assert r.status_code == 416 and r.headers["content-range"] == f"bytes */{len(data)}"


def test_flac_is_served_as_audio_flac(client, fake, alice):
    data = add_track(client, fake, "f1", "flac", af.flac(audio_bytes=300_000))
    r = client.get("/api/tracks/f1/stream", headers={"Range": "bytes=0-3"})
    assert r.status_code == 206 and r.headers["content-type"] == "audio/flac" and r.content == b"fLaC"
    assert len(data) > 300_000


def test_drive_ignoring_range_never_yields_wrong_206(client, fake, alice):
    data = add_track(client, fake)
    fake.ignore_range.add("ext-s1")
    r = client.get("/api/tracks/s1/stream", headers={"Range": "bytes=5000-"})
    assert r.status_code == 200 and r.content == data and "content-range" not in r.headers


def test_expired_access_token_is_renewed_transparently(client, fake, connect):
    connect(expired=True)
    data = add_track(client, fake)
    r = client.get("/api/tracks/s1/stream", headers={"Range": "bytes=0-99"})
    assert r.status_code == 206 and r.content == data[:100]
    assert any(t["grant_type"] == "refresh_token" for t in fake.token_requests)


def test_revoked_authorization_is_401_without_leaking_tokens(client, fake, alice):
    add_track(client, fake)
    fake.valid_tokens, fake.refresh_valid = set(), False
    r = client.get("/api/tracks/s1/stream", headers={"Range": "bytes=0-9"})
    assert r.status_code == 401 and r.json()["detail"]["code"] == "drive_auth_required"
    assert "access-" not in r.text and "refresh" not in r.text.lower().replace("renov", "")


@pytest.mark.parametrize(("status", "reason", "expected"), [(403, "forbidden", 403), (404, "notFound", 404), (503, "", 502)])
def test_inaccessible_files_map_to_clear_errors(client, fake, alice, status, reason, expected):
    add_track(client, fake)
    fake.faults.extend(Fault(status, reason, path_contains="alt=media") for _ in range(10))
    r = client.get("/api/tracks/s1/stream", headers={"Range": "bytes=0-9"})
    assert r.status_code == expected and r.json()["detail"]["code"].startswith("drive_")


def test_network_error_opening_stream_is_502(client, fake, alice):
    add_track(client, fake)
    fake.faults.extend(Fault(0, network=True, path_contains="alt=media") for _ in range(10))
    assert client.get("/api/tracks/s1/stream", headers={"Range": "bytes=0-9"}).status_code == 502


def test_other_accounts_tracks_are_404(client, fake, alice):
    add_track(client, fake)
    client.cookies.clear()
    login(client, fake, "bob")
    assert client.get("/api/tracks/s1/stream").status_code == 404
    assert fake.media_requests() == []


def test_rapid_track_switching_closes_every_upstream(client, fake, alice):
    for i in range(5):
        add_track(client, fake, f"q{i}")
    for _ in range(3):
        for i in range(5):
            assert client.get(f"/api/tracks/q{i}/stream", headers={"Range": "bytes=0-2047"}).status_code == 206
    assert fake.closed_streams == len(fake.media_requests()) == 15


def _asgi_get_then_disconnect(app, path: str, cookie: str, chunks_before_disconnect=1):
    """Petición ASGI real que se desconecta tras recibir N bloques del cuerpo (como un
    navegador que cambia de canción). TestClient no sirve: acumula la respuesta entera."""
    received: list[bytes] = []
    status: dict = {}

    async def run() -> None:
        disconnect = anyio.Event()

        async def receive():
            await disconnect.wait()
            return {"type": "http.disconnect"}

        async def send(msg):
            if msg["type"] == "http.response.start":
                status["code"] = msg["status"]
            elif msg["type"] == "http.response.body" and msg.get("body"):
                received.append(msg["body"])
                if len(received) >= chunks_before_disconnect:
                    disconnect.set()

        scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "GET", "scheme": "http",
                 "path": path, "raw_path": path.encode(), "query_string": b"", "root_path": "", "server": ("testserver", 80),
                 "client": ("127.0.0.1", 5555), "headers": [(b"host", b"testserver"), (b"cookie", cookie.encode()), (b"range", b"bytes=0-")]}
        with anyio.fail_after(10):
            await app(scope, receive, send)

    return run, received, status


def test_cancellation_stops_reading_from_drive(client, fake, alice):
    data = add_track(client, fake, data=af.mp3(frames=20_000))  # ~8 MB
    cookie = "; ".join(f"{k}={v}" for k, v in client.cookies.items())
    run, received, status = _asgi_get_then_disconnect(client.app, "/api/tracks/s1/stream", cookie)
    client.portal.call(run)
    assert status["code"] == 206 and received
    assert fake.closed_streams == 1  # conexión con Drive cerrada al desconectarse el navegador
    assert fake.media_bytes < len(data) / 4  # sin descarga completa en segundo plano


def test_streaming_does_not_buffer_the_whole_file(client, fake, alice):
    data = add_track(client, fake, data=af.mp3(frames=20_000))
    with client.stream("GET", "/api/tracks/s1/stream", headers={"Range": "bytes=0-"}) as r:
        assert r.status_code == 206 and r.headers["content-length"] == str(len(data))
        total = sum(len(c) for c in r.iter_bytes())
    assert total == len(data)


def test_prefetched_head_is_served_instantly_and_rest_by_range(client, fake, alice):
    """Una sola respuesta continua: el inicio sale de la caché y el resto se encadena desde
    Drive pidiendo solo lo que falta (no se vuelve a descargar el inicio)."""
    data = add_track(client, fake, data=b"\xff\xfb" + bytes(range(256)) * 8000)  # ~2 MB
    n = len(data)
    assert client.post("/api/tracks/s1/prefetch").status_code == 204
    before = fake.media_bytes
    r = client.get("/api/tracks/s1/stream", headers={"Range": "bytes=0-"})
    assert r.status_code == 206 and r.content == data
    assert r.headers["content-range"] == f"bytes 0-{n - 1}/{n}" and r.headers["content-length"] == str(n)
    assert fake.media_bytes - before == n - 1024 * 1024  # de Drive solo el resto
    # Un rango corto que cabe en la caché se sirve sin tocar Drive.
    before = fake.media_bytes
    small = client.get("/api/tracks/s1/stream", headers={"Range": "bytes=0-999"})
    assert small.status_code == 206 and small.content == data[:1000] and fake.media_bytes == before


def test_prefetch_ignores_foreign_or_missing_tracks(client, fake, alice):
    assert client.post("/api/tracks/nope/prefetch").status_code == 204


def test_stream_waits_for_inflight_prefetch_instead_of_second_read(client, fake, alice):
    import threading
    data = add_track(client, fake, data=b"\xff\xfb" + bytes(range(256)) * 8000)
    hc = client.app.state.head_cache = __import__("app.services.audio.head_cache", fromlist=["HeadCache"]).HeadCache()
    acc = client.get("/api/auth/session").json()["account"]["id"]
    pend = hc.begin(acc, "s1", len(data))  # precarga «en curso», llegando por partes
    assert pend is not None

    def arrive():
        for i in range(0, 1024 * 1024, 256 * 1024):
            pend.append(data[i : i + 256 * 1024])
        hc.finish(acc, "s1", len(data), True)

    threading.Timer(0.3, arrive).start()
    before = fake.media_bytes
    r = client.get("/api/tracks/s1/stream", headers={"Range": "bytes=0-"})
    assert r.status_code == 206 and r.content == data
    assert fake.media_bytes - before == len(data) - 1024 * 1024  # el inicio no se leyó dos veces
