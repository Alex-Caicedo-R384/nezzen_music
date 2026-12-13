from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.staticfiles import StaticFiles

import httpx

from app.api import auth, collections, drive, editor, enrichment, folders, health, lyrics, preferences, scans, tracks
from app.api.csrf import CSRFMiddleware
from app.core.config import APP_VERSION, Settings, get_settings
from app.db.migrate import upgrade_to_head
from app.db.session import make_engine, make_session_factory
from app.services.auth.clients import load_profiles
from app.services.auth.oauth import OAuthService
from app.services.drive.client import DriveClient
from app.services.drive.tokens import TokenStore
from app.services.artwork import ArtworkCache
from app.services.enrichment.auto import AutoEnricher, AutoLimits
from app.services.enrichment import EnrichLimits, EnrichmentManager
from app.services.audio.head_cache import HeadCache
from app.services.library import queries as library_queries
from app.services.scanner.manager import ScanManager
from app.services.lyrics.service import LyricsService


def create_app(settings: Settings | None = None, transport: httpx.BaseTransport | None = None, sleep=None) -> FastAPI:  # noqa: ANN001
    """``transport``/``sleep`` permiten simular Google en pruebas sin red."""
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        upgrade_to_head(settings.database_path)  # nunca create_all; no se recrea la base
        engine = make_engine(settings.database_path)
        factory = make_session_factory(engine)
        factory.configure(info={"lyrics_memory_only": settings.lyrics_memory_only})
        http = httpx.Client(transport=transport, follow_redirects=True) if transport else httpx.Client(follow_redirects=True)
        store = TokenStore(settings.secrets_path)
        profiles = load_profiles(settings)
        oauth = OAuthService({n: p.client for n, p in profiles.items() if p.client}, store, http)

        def client_factory(cancel, account_id):  # noqa: ANN001, ANN202
            kw = {"sleep": sleep} if sleep else {}
            return DriveClient(http, lambda force: oauth.access_token(account_id, force), settings.drive_page_size,
                               settings.drive_max_retries, settings.drive_backoff_base, cancel=cancel, **kw)

        manager = ScanManager(factory, client_factory, settings.sync_batch_size)
        manager.mark_interrupted()
        settings.cache_dir.mkdir(parents=True, exist_ok=True)
        app.state.settings = settings
        app.state.engine = engine
        app.state.session_factory = factory
        app.state.http = http
        app.state.token_store = store
        app.state.oauth = oauth
        app.state.oauth_profiles = profiles
        app.state.client_factory = client_factory
        app.state.scan_manager = manager
        app.state.artwork = ArtworkCache(settings.cache_dir)
        app.state.head_cache = HeadCache(settings.cache_dir / "heads", settings.audio_head_disk_cache_mb * 1024 * 1024)
        app.state.enrichment = EnrichmentManager(factory, client_factory, app.state.artwork, EnrichLimits(
            settings.enrich_concurrency, settings.enrich_max_bytes_per_file, settings.enrich_max_full_download,
            settings.enrich_max_tracks_per_job))
        app.state.lyrics = LyricsService(factory, settings.enrich_max_bytes_per_file, persist_content=not settings.lyrics_memory_only)
        app.state.auto_enrich = AutoEnricher(factory, client_factory, app.state.enrichment, AutoLimits(
            settings.enrich_auto_concurrency, settings.enrich_session_budget, settings.enrich_error_threshold,
            settings.enrich_backoff_base), globally_enabled=settings.enrich_auto)
        # Tras cada sincronización: lo recién descubierto entra en la cola con prioridad media.
        manager.on_finished = lambda job: app.state.auto_enrich.seed(job.account_id, recent_since=job.started_utc)
        library_queries.hide_pending_seconds = settings.enrich_hide_pending_seconds if settings.enrich_auto else 0
        yield
        library_queries.hide_pending_seconds = 0
        app.state.auto_enrich.shutdown()
        manager.cancel()
        manager.wait(5)
        for job in [app.state.enrichment.current] if app.state.enrichment.current else []:
            job.cancel_event.set()
        app.state.enrichment.wait(5)
        http.close()
        engine.dispose()

    app = FastAPI(title="Nezzen Music", version=APP_VERSION, lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "Range", "X-Nezzen-CSRF"],
    )
    app.add_middleware(CSRFMiddleware, allowed_origins=[*settings.cors_origins, settings.frontend_url])
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_hosts)
    for r in (health.router, auth.router, drive.router, folders.router, scans.router, tracks.router, collections.router, editor.router, enrichment.router, lyrics.router, preferences.router):
        app.include_router(r, prefix="/api")

    dist = Path(settings.frontend_dist)
    if (dist / "index.html").is_file():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        def spa(full_path: str):
            if full_path.startswith("api/"):
                from fastapi import HTTPException

                raise HTTPException(404)
            candidate = (dist / full_path).resolve()
            if full_path and candidate.is_file() and dist.resolve() in candidate.parents:
                return FileResponse(candidate)
            return FileResponse(dist / "index.html")

    return app


def app_factory() -> FastAPI:
    return create_app()
