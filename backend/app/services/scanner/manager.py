"""Gestiona un único trabajo de sincronización a la vez en un hilo de fondo."""
from __future__ import annotations

import threading
from collections.abc import Callable
from datetime import UTC, datetime

from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

from app.models import MusicFolder, Scan
from app.services.drive.client import DriveClient
from app.services.drive.errors import DriveError
from app.services.scanner.drive_sync import SOURCE, full_sync_folder, get_changes_token, incremental_sync, set_changes_token
from app.services.scanner.job import ScanJob, ScanProgress

ClientFactory = Callable[[threading.Event, str], DriveClient]  # (cancelación, account_id)


class ScanAlreadyRunning(RuntimeError):
    pass


class ScanManager:
    def __init__(self, factory: sessionmaker[Session], client_factory: ClientFactory, batch_size: int = 500,
                 on_finished: Callable[[ScanJob], None] | None = None) -> None:
        self._factory = factory
        self.on_finished = on_finished
        self._client_factory = client_factory
        self._batch = batch_size
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self.current: ScanJob | None = None

    def mark_interrupted(self) -> None:
        """Al arrancar: escaneos que quedaron 'running' por un cierre abrupto."""
        with self._factory.begin() as s:
            s.execute(
                update(Scan)
                .where(Scan.status == "running")
                .values(status="interrupted", finished_utc=datetime.now(UTC), message="Interrumpido por reinicio del backend")
            )

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def current_for(self, account_id: str) -> ScanJob | None:
        """El trabajo solo es visible para la cuenta que lo lanzó."""
        job = self.current
        return job if job is not None and job.account_id == account_id else None

    def start(self, account_id: str, mode: str, folder_ids: list[str]) -> ScanJob:
        with self._lock:
            if self.running:
                raise ScanAlreadyRunning()
            job = ScanJob(folder_ids=folder_ids, account_id=account_id, mode=mode)
            self.current = job
            self._thread = threading.Thread(target=self._run, args=(job,), name="nezzen-sync", daemon=True)
            self._thread.start()
            return job

    def cancel(self, account_id: str | None = None) -> ScanJob | None:
        job = self.current if account_id is None else self.current_for(account_id)
        if job and job.status == "running":
            job.cancel_event.set()
        return job

    def wait(self, timeout: float | None = None) -> None:
        if self._thread:
            self._thread.join(timeout)

    def _run(self, job: ScanJob) -> None:
        results: list[str] = []
        client = self._client_factory(job.cancel_event, job.account_id)
        try:
            if job.mode == "incremental":
                r = incremental_sync(self._factory, client, job, self._batch)
                if r == "needs_full":
                    # Sin token de cambios: primera sincronización completa de todas las raíces.
                    with self._factory() as s:
                        job.folder_ids = list(s.scalars(select(MusicFolder.id).where(
                            MusicFolder.source == SOURCE, MusicFolder.enabled, MusicFolder.account_id == job.account_id)))
                    job.mode = "full"
                else:
                    results.append(r)
                    # Raíces añadidas después de guardar el token: sus archivos previos no
                    # aparecen en la Changes API, así que necesitan un recorrido completo.
                    with self._factory() as s:
                        fresh = list(s.scalars(select(MusicFolder.id).where(
                            MusicFolder.source == SOURCE, MusicFolder.enabled, MusicFolder.account_id == job.account_id,
                            MusicFolder.last_scan_status.is_(None))))
                    if fresh and r == "completed":
                        job.folder_ids, job.mode = fresh, "full"
            if job.mode == "full":
                results.extend(self._run_full(job, client))
        except DriveError as exc:
            results.append("failed")
            job.message = str(exc)
            job.add_error("Drive", str(exc))
        except Exception as exc:  # noqa: BLE001
            results.append("failed")
            job.message = f"Error inesperado: {type(exc).__name__}"
            job.add_error("backend", job.message)
        job.progress.phase = "done"
        job.progress.api_calls = client.calls
        job.finished_utc = datetime.now(UTC)
        for state in ("failed", "cancelled", "partial"):
            if state in results:
                job.status = state
                break
        else:
            job.status = "completed"
        if self.on_finished is not None:
            try:
                self.on_finished(job)  # p. ej. encolar el enriquecimiento de lo nuevo
            except Exception:  # noqa: BLE001
                pass

    def _run_full(self, job: ScanJob, client: DriveClient) -> list[str]:
        # El token se toma ANTES del recorrido para no perder cambios ocurridos durante él.
        with self._factory() as s:
            have_token = get_changes_token(s, job.account_id) is not None
        start_token = None if have_token else client.start_page_token()
        results: list[str] = []
        for fid in job.folder_ids:
            if job.cancel_event.is_set():
                results.append("cancelled")
                break
            carry = job.progress
            job.progress = ScanProgress(errors=carry.errors, errors_count=carry.errors_count)
            results.append(full_sync_folder(self._factory, client, fid, job, self._batch))
            job.folders_done += 1
        if start_token and results and all(r == "completed" for r in results):
            with self._factory.begin() as s:
                set_changes_token(s, job.account_id, start_token)
        return results
