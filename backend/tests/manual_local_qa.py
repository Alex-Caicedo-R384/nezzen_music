"""Servidor QA con React compilado, SQLite temporal y Drive simulado.

Desde backend: python -m tests.manual_local_qa
Abrir http://127.0.0.1:18765/qa-login . Nunca usa una cuenta real.
"""
import io
from pathlib import Path
import tempfile
import wave

import httpx
import uvicorn
from fastapi.responses import RedirectResponse
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from tests.conftest import CSRF, login
from tests.fake_drive import FakeDrive
from tests.test_stream import add_track


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="nezzen-ui-qa-") as directory:
        root = Path(directory)
        origin = "http://127.0.0.1:18765"
        settings = Settings(
            data_dir=root, secrets_dir=root / "secrets", enrich_auto=False,
            google_client_id="test-client.apps.googleusercontent.com", google_client_secret="test-secret",
            google_picker_api_key=None, google_project_number=None,
            community_oauth_file=root / "no-community.json",
            frontend_url=origin, oauth_redirect_uri=origin + "/api/auth/google/callback",
            cors_origins=[origin], allowed_hosts=["127.0.0.1", "testserver"],
        )
        fake = FakeDrive()
        app = create_app(settings, transport=httpx.MockTransport(fake.handler))
        audio = io.BytesIO()
        with wave.open(audio, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(22050)
            wav.writeframes(b"\0\0" * 22050 * 30)
        with TestClient(app, headers=CSRF) as client:
            login(client, fake)
            add_track(client, fake, tid="synthetic-windows-qa", ext="wav", data=audio.getvalue())
            cookie = client.cookies.get("nezzen_session")

        @app.get("/qa-login", include_in_schema=False)
        def qa_login():
            response = RedirectResponse("/")
            response.set_cookie("nezzen_session", cookie, httponly=True, samesite="lax")
            return response

        # La SPA es catch-all: colocar esta ruta de QA antes de ella.
        app.router.routes.insert(0, app.router.routes.pop())
        uvicorn.run(app, host="127.0.0.1", port=18765, access_log=False)


if __name__ == "__main__":
    main()
