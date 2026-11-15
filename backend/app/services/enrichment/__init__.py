"""Enriquecimiento controlado de metadatos y portadas (Entrega C).

Reglas:
- Trabajos manuales: canciones pedidas explícitamente (selección, álbum o carpeta), con un
  tope por trabajo. La cola automática con prioridades vive en ``auto.py`` y comparte esta
  lógica por canción, con presupuesto de transferencia por sesión.
- Lectura parcial por rangos con presupuesto por archivo. Si un archivo exige más
  bytes, o Drive ignora ``Range``, la canción queda ``needs_authorization`` y NO se
  descarga completa hasta que el usuario lo autorice (``allow_large``), con un tope.
- No se vuelve a leer un archivo ya enriquecido cuya huella (md5 de Drive, o tamaño y
  fecha) no ha cambiado, salvo ``force``.
- Etiqueta ausente = campo vacío; el título sigue siendo el nombre de archivo
  (``title_from_tags = False``). Nunca se infieren artista ni álbum del nombre.
- Error de autenticación: se detiene el trabajo sin tocar el resto de canciones.
"""
from __future__ import annotations

import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.models import Track
from app.services.artwork import ArtworkCache, InvalidArtwork
from app.services.drive.client import DriveClient, RangeIgnored, TransferLimitExceeded
from app.services.drive.errors import DriveAuthError, DriveCancelled, DriveError, DriveNotFound, DrivePermissionError
from app.services.metadata.range_reader import ReadBudgetExceeded
from app.services.metadata.reader import UnsupportedOrCorrupt, read_metadata
from app.services.metadata.fingerprint import fingerprint
from app.services.lyrics.service import cache_embedded
from app.services.scanner.formats import stem
from app.services.text import build_search_text


@dataclass
class EnrichLimits:
    concurrency: int = 3
    max_bytes_per_file: int = 8 * 1024 * 1024
    max_full_download: int = 300 * 1024 * 1024
    max_tracks_per_job: int = 1000


@dataclass
class EnrichJob:
    account_id: str
    track_ids: list[str]
    force: bool = False
    allow_large: bool = False
    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    status: str = "running"  # running | completed | cancelled | failed
    total: int = 0
    done: int = 0
    enriched: int = 0
    skipped: int = 0
    failed: int = 0
    needs_authorization: list[dict] = field(default_factory=list)
    errors: list[dict] = field(default_factory=list)
    bytes_read: int = 0
    current: str | None = None
    message: str | None = None
    started_utc: datetime = field(default_factory=lambda: datetime.now(UTC))
    finished_utc: datetime | None = None
    updated_ids: list[str] = field(default_factory=list)
    cancel_event: threading.Event = field(default_factory=threading.Event)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def add(self, **kw) -> None:  # noqa: ANN003
        with self._lock:
            for k, v in kw.items():
                setattr(self, k, getattr(self, k) + v)


class EnrichAlreadyRunning(RuntimeError):
    pass


class _Abort(Exception):
    pass


class EnrichmentManager:
    def __init__(self, factory: sessionmaker[Session], client_factory, artwork: ArtworkCache, limits: EnrichLimits) -> None:  # noqa: ANN001
        self._factory = factory
        self._client_factory = client_factory
        self._artwork = artwork
        self.limits = limits
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self.current: EnrichJob | None = None
        self._inflight: set[str] = set()  # evita leer dos veces la misma canción a la vez (manual + automático)
        self._inflight_lock = threading.Lock()

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def current_for(self, account_id: str) -> EnrichJob | None:
        job = self.current
        return job if job is not None and job.account_id == account_id else None

    def start(self, account_id: str, track_ids: list[str], force: bool = False, allow_large: bool = False) -> EnrichJob:
        with self._lock:
            if self.running:
                raise EnrichAlreadyRunning()
            job = EnrichJob(account_id, track_ids[: self.limits.max_tracks_per_job], force, allow_large)
            job.total = len(job.track_ids)
            self.current = job
            self._thread = threading.Thread(target=self._run, args=(job,), name="nezzen-enrich", daemon=True)
            self._thread.start()
            return job

    def cancel(self, account_id: str) -> EnrichJob | None:
        job = self.current_for(account_id)
        if job and job.status == "running":
            job.cancel_event.set()
        return job

    def wait(self, timeout: float | None = None) -> None:
        if self._thread:
            self._thread.join(timeout)

    # --- ejecución ---
    def _run(self, job: EnrichJob) -> None:
        client = self._client_factory(job.cancel_event, job.account_id)
        try:
            with ThreadPoolExecutor(max_workers=max(1, self.limits.concurrency)) as pool:
                for _ in pool.map(lambda tid: self._one(job, client, tid), job.track_ids):
                    pass
            job.status = "cancelled" if job.cancel_event.is_set() else "completed"
        except _Abort as exc:
            job.status, job.message = "failed", str(exc)
        except Exception as exc:  # noqa: BLE001
            job.status, job.message = "failed", f"Error inesperado: {type(exc).__name__}"
        finally:
            job.current = None
            job.finished_utc = datetime.now(UTC)
            self._gc(job.account_id)

    def _gc(self, account_id: str) -> None:
        try:
            with self._factory() as s:
                refs = set(s.scalars(select(Track.artwork_hash).where(Track.account_id == account_id, Track.artwork_hash.is_not(None))))
            self._artwork.gc(account_id, refs)
        except Exception:  # noqa: BLE001
            pass

    def _one(self, job: EnrichJob, client: DriveClient, track_id: str) -> str:
        if job.cancel_event.is_set() or job.status == "failed":
            return "cancelled"
        with self._inflight_lock:
            if track_id in self._inflight:
                return "busy"
            self._inflight.add(track_id)
        try:
            return self._one_claimed(job, client, track_id)
        finally:
            with self._inflight_lock:
                self._inflight.discard(track_id)

    def process(self, job: EnrichJob, client: DriveClient, track_id: str) -> str:
        """Procesa una canción para la cola automática. Devuelve el resultado
        (enriched | skipped | failed | invalid | needs_authorization | cancelled | busy)."""
        return self._one(job, client, track_id)

    def _one_claimed(self, job: EnrichJob, client: DriveClient, track_id: str) -> str:
        with self._factory() as s:
            t = s.get(Track, track_id)
            if t is None or t.account_id != job.account_id:
                job.add(done=1, skipped=1)
                return "skipped"
            snap = {"ext": t.external_id, "size": t.size_bytes, "fp": fingerprint(t), "state": t.enrichment_state,
                    "efp": t.enriched_fingerprint, "avail": t.availability, "title": t.title, "filename": t.filename}
        if not job.force and snap["state"] == "enriched" and snap["efp"] == snap["fp"]:
            job.add(done=1, skipped=1)  # sin cambios desde el último enriquecimiento: no se relee
            return "skipped"
        if snap["avail"] != "available":
            job.add(done=1, skipped=1)
            return "skipped"
        job.current = snap["filename"]
        size = snap["size"] or 0
        try:
            result = self._read(job, client, snap["ext"], size, snap["filename"])
        except _NeedsAuth as exc:
            self._mark(track_id, "needs_authorization", exc.reason)
            with job._lock:
                job.needs_authorization.append({"id": track_id, "title": snap["title"], "size_bytes": size, "reason": exc.reason})
            job.add(done=1)
            return "needs_authorization"
        except DriveCancelled:
            return "cancelled"
        except DriveAuthError as exc:
            job.cancel_event.set()
            raise _Abort(f"Autorización de Google caducada o revocada: {exc}") from exc
        except (UnsupportedOrCorrupt, DrivePermissionError, DriveNotFound, TransferLimitExceeded, DriveError) as exc:
            msg = _error_text(exc)
            self._mark(track_id, "error", msg)
            with job._lock:
                if len(job.errors) < 50:
                    job.errors.append({"id": track_id, "title": snap["title"], "error": msg})
            job.add(done=1, failed=1)
            # Archivo ilegible: no indica un problema de la API (no cuenta para el backoff).
            return "invalid" if isinstance(exc, (UnsupportedOrCorrupt, DrivePermissionError, DriveNotFound)) else "failed"
        self._save(job, track_id, snap, result)
        job.add(done=1, enriched=1, bytes_read=result.bytes_fetched)
        return "enriched"

    def _read(self, job: EnrichJob, client: DriveClient, ext: str, size: int, filename: str | None = None):  # noqa: ANN202
        lim = self.limits
        if size <= 0:
            raise UnsupportedOrCorrupt("Drive no informa el tamaño del archivo")

        def fetch(a: int, b: int) -> bytes:
            if job.cancel_event.is_set():
                raise DriveCancelled("Cancelado")
            return client.read_range(ext, a, b)

        try:
            return read_metadata(fetch, size, max_bytes=lim.max_bytes_per_file, filename=filename)
        except ReadBudgetExceeded:
            reason = f"Leer las etiquetas exige más de {lim.max_bytes_per_file // (1024 * 1024)} MiB"
        except RangeIgnored:
            reason = "Google Drive no aceptó la lectura parcial (Range) para este archivo"
        if not job.allow_large:
            raise _NeedsAuth(f"{reason}. Requiere autorizar la descarga completa ({size / 1048576:.1f} MiB).")
        if size > lim.max_full_download:
            raise TransferLimitExceeded(f"El archivo ({size / 1048576:.0f} MiB) supera el límite de descarga completa configurado.")
        data = client.download_limited(ext, lim.max_full_download)
        r = read_metadata(lambda a, b: data[a : b + 1], len(data), max_bytes=len(data) + 1, filename=filename)
        r.bytes_fetched = len(data)
        return r

    def _mark(self, track_id: str, state: str, message: str) -> None:
        with self._factory.begin() as s:
            t = s.get(Track, track_id)
            if t is not None:
                t.enrichment_state, t.metadata_error = state, message[:500]

    def _save(self, job: EnrichJob, track_id: str, snap: dict, r) -> None:  # noqa: ANN001
        md = r.metadata
        digest, art_state = None, "absent"
        if r.artwork_skipped:
            art_state = "error"  # existe pero excede el presupuesto; no se marca como ausente
        if r.artwork:
            try:
                digest, art_state = self._artwork.store(job.account_id, r.artwork), "present"
            except InvalidArtwork:
                art_state = "error"
        with self._factory.begin() as s:
            s.connection().exec_driver_sql("BEGIN IMMEDIATE")
            t = s.get(Track, track_id)
            if t is None or t.account_id != job.account_id:
                return
            if fingerprint(t) != snap["fp"]:
                return  # el archivo cambió durante la lectura: se reintentará
            t.title = md.title or stem(t.filename)
            t.title_from_tags = bool(md.title)
            for k in ("artist", "album_artist", "album", "genre", "year", "duration_ms", "bitrate_kbps", "sample_rate_hz",
                      "track_number", "track_total", "disc_number", "disc_total", "bits_per_sample", "channels", "codec"):
                setattr(t, k, getattr(md, k))
            if digest is None and r.artwork_skipped and t.artwork_hash:
                pass  # conservar una portada válida ya cacheada en lugar de vaciarla
            else:
                t.artwork_hash, t.artwork_state = digest, art_state
            t.enrichment_state, t.metadata_error = "enriched", None
            t.enriched_fingerprint, t.enriched_utc = snap["fp"], datetime.now(UTC)
            t.metadata_bytes_read = r.bytes_fetched
            t.sync_state = "synced"
            t.search_text = build_search_text(t.title, t.artist, t.album, t.album_artist, t.genre, t.filename)
            cache_embedded(s, t, r.lyrics_content, r.lyrics_error)
        with job._lock:
            job.updated_ids.append(track_id)


class _NeedsAuth(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def _error_text(exc: Exception) -> str:
    if isinstance(exc, DrivePermissionError):
        return "Sin permiso para leer el archivo en Google Drive."
    if isinstance(exc, DriveNotFound):
        return "El archivo ya no existe o no está autorizado en Google Drive."
    if isinstance(exc, UnsupportedOrCorrupt):
        return f"No se pudieron leer las etiquetas: {exc}"
    return str(exc)[:300]
