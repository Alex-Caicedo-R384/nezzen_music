"""Medición de primer cuerpo ASGI con Drive sintético y ancho de banda controlado.

Ejecutar con ``pytest -q -s tests/test_playback_latency.py`` para ver las métricas.
No utiliza sockets, bibliotecas musicales, credenciales ni bases de datos reales.
Los tiempos se informan; las aserciones usan orden de eventos y bytes, no umbrales
de tiempo ajustados que dependan de la carga de la máquina.
"""
from __future__ import annotations

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import anyio
import httpx

from tests.conftest import login
from tests.test_stream import add_track


class PacedStream(httpx.SyncByteStream):
    """Misma latencia y caudal para cada petición externa de los dos escenarios."""

    def __init__(self, stream: httpx.SyncByteStream) -> None:
        self.stream = stream

    def __iter__(self):
        it = iter(self.stream)
        delay = 0.100
        while True:
            time.sleep(delay)
            chunk = next(it, None)
            if chunk is None:
                return
            yield chunk
            delay = 0.010  # FakeDrive entrega 16 KiB: ~1,56 MiB/s tras el primer bloque.

    def close(self) -> None:
        self.stream.close()


async def first_body(app, fake, track_id: str, cookie: str) -> dict:
    """Observa el primer cuerpo real y desconecta, sin buffering de TestClient."""
    disconnect = anyio.Event()
    before_bytes = fake.media_bytes
    before_requests = len(fake.media_requests())
    started = time.perf_counter()
    result = {}
    request_sent = False

    async def receive():
        nonlocal request_sent
        if not request_sent:
            request_sent = True
            return {"type": "http.request", "body": b"", "more_body": False}
        await disconnect.wait()
        return {"type": "http.disconnect"}

    async def send(message):
        if message["type"] == "http.response.start":
            result["status"] = message["status"]
            result["headers_ms"] = round((time.perf_counter() - started) * 1000, 2)
        elif message["type"] == "http.response.body" and message.get("body") and "body" not in result:
            result["first_body_ms"] = round((time.perf_counter() - started) * 1000, 2)
            result["body"] = message["body"]
            result["upstream_bytes_before_first_body"] = fake.media_bytes - before_bytes
            result["new_upstream_requests"] = len(fake.media_requests()) - before_requests
            disconnect.set()

    path = f"/api/tracks/{track_id}/stream"
    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "GET", "scheme": "http",
        "path": path, "raw_path": path.encode(), "query_string": b"", "root_path": "", "server": ("testserver", 80),
        "client": ("127.0.0.1", 5555),
        "headers": [(b"host", b"testserver"), (b"cookie", cookie.encode()), (b"range", b"bytes=0-")],
    }
    with anyio.fail_after(10):
        await app(scope, receive, send)
    return result


def test_measure_cold_inflight_and_completed_prefetch(client, fake, monkeypatch):
    login(client, fake, "alice")
    data = b"\xff\xfb" + bytes(range(256)) * 8192
    add_track(client, fake, "cold", data=data)
    add_track(client, fake, "inflight", data=data)
    cookie = "; ".join(f"{key}={value}" for key, value in client.cookies.items())
    prefetch_started = threading.Event()
    original_media = fake._media

    def paced_media(file_id, range_header):
        response = original_media(file_id, range_header)
        response.stream = PacedStream(response.stream)
        if file_id == "ext-inflight":
            prefetch_started.set()
        return response

    monkeypatch.setattr(fake, "_media", paced_media)
    cold = client.portal.call(first_body, client.app, fake, "cold", cookie)
    with ThreadPoolExecutor(max_workers=1) as worker:
        prefetch = worker.submit(client.post, "/api/tracks/inflight/prefetch")
        assert prefetch_started.wait(5), "La precarga sintética no llegó a Drive"
        inflight = client.portal.call(first_body, client.app, fake, "inflight", cookie)
        assert prefetch.result(timeout=5).status_code == 204
    warm = client.portal.call(first_body, client.app, fake, "inflight", cookie)

    for measurement in (cold, inflight, warm):
        body = measurement.pop("body")
        measurement["response_first_body_bytes"] = len(body)
        assert measurement["status"] == 206
        assert body == data[:len(body)]
    print("PLAYBACK_LATENCY " + json.dumps({"cold": cold, "inflight": inflight, "warm": warm}, sort_keys=True))

    # Contratos de seguridad y reutilización; no fijan como deseable la espera actual.
    assert cold["response_first_body_bytes"] < len(data)
    assert cold["new_upstream_requests"] == 1
    assert warm["upstream_bytes_before_first_body"] == 0
    assert warm["new_upstream_requests"] == 0
    # El inicio de cada canción se lee de Drive una sola vez (frío + precarga). Las demás
    # lecturas son el RESTO, encadenado en la misma respuesta y lanzado tras el primer
    # bloque para solapar la latencia de Drive con la reproducción.
    starts = [r for r in fake.media_requests() if r.headers.get("range", "").startswith("bytes=0-")]
    assert len(starts) == 2
    assert all(not r.headers.get("range", "").startswith("bytes=0-") for r in fake.media_requests() if r not in starts)
    # Una precarga aún en curso debe compartir los bytes conforme llegan, no obligar
    # al reproductor a esperar todo el MiB. Falla con la implementación anterior.
    assert inflight["upstream_bytes_before_first_body"] < 1024 * 1024
    assert inflight["new_upstream_requests"] == 0
