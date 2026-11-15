import time
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.services.drive.tokens import TokenStore
from tests.fake_drive import FakeDrive

CSRF = {"X-Nezzen-CSRF": "1"}


@pytest.fixture
def settings(tmp_path):
    return Settings(
        data_dir=tmp_path / "data",
        secrets_dir=tmp_path / "secrets",
        frontend_dist=tmp_path / "no-dist",
        community_oauth_file=tmp_path / "no-community.json",
        allowed_hosts=["testserver", "127.0.0.1"],
        google_client_id="test-client.apps.googleusercontent.com",
        google_client_secret="test-secret",
        google_picker_api_key="test-picker-key",
        google_project_number="123456789",
        google_client_type="web",  # independiente del .env local del desarrollador
        google_access_mode="full",
        lyrics_memory_only=False,  # cobertura del almacenamiento legado; modo nuevo probado aparte
        enrich_auto=False,  # la cola automática se prueba de forma explícita en test_auto_enrich.py
        oauth_redirect_uri="http://127.0.0.1:5173/api/auth/google/callback",
        frontend_url="http://127.0.0.1:5173",
        drive_backoff_base=0.01,
        sync_batch_size=3,  # lotes pequeños para ejercitar el procesamiento por lotes
    )


@pytest.fixture
def fake():
    return FakeDrive()


@pytest.fixture
def sleeps():
    return []


@pytest.fixture
def app(settings, fake, sleeps):
    return create_app(settings, transport=httpx.MockTransport(fake.handler), sleep=sleeps.append)


@pytest.fixture
def client(app):
    with TestClient(app, headers=CSRF) as c:
        yield c


def start_auth(client, **params):
    r = client.get("/api/auth/google/start", params=params, follow_redirects=False)
    assert r.status_code == 302, r.text
    q = {k: v[0] for k, v in parse_qs(urlparse(r.headers["location"]).query).items()}
    return r, q


def login(client, fake, user="alice", **start_params):
    """Flujo OAuth completo contra Google simulado. Deja la cookie de sesión en ``client``."""
    _r, q = start_auth(client, **start_params)
    code = f"code-{user}-{time.monotonic_ns()}"
    fake.challenges[code] = q["code_challenge"]
    r = client.get("/api/auth/google/callback", params={"code": code, "state": q["state"]}, follow_redirects=False)
    assert r.status_code == 302 and "auth=connected" in r.headers["location"], r.headers.get("location")
    return client.get("/api/auth/session").json()["account"]


@pytest.fixture
def connect(client, fake, settings):
    """Inicia sesión como «alice» (opcionalmente con el access token ya caducado)."""

    def _do(expired: bool = False, user: str = "alice"):
        acc = login(client, fake, user)
        if expired:
            store = TokenStore(settings.secrets_path)
            t = store.load(acc["id"])
            t.expires_at = time.time() - 10
            store.save(acc["id"], t)
        return acc

    return _do


def wait_sync(client, timeout=10.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get("/api/scans/current").json()
        if job and job["status"] != "running":
            return job
        time.sleep(0.02)
    raise AssertionError("la sincronización no terminó")
