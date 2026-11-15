"""Cola automática de enriquecimiento con prioridades, una por cuenta.

Reglas:
- Prioridades: ``high`` (visibles, seleccionada, panel de detalles), ``medium`` (álbum o
  artista explorado, canciones recién incorporadas) y ``low`` (resto de pendientes). Una
  canción aparece una sola vez: volver a encolarla solo puede subir su prioridad.
- Al cambiar la vista, las antiguas visibles que siguen en cola bajan a ``low``.
- Solo lectura parcial (``EnrichmentManager.process``): un archivo que exija descargarse
  completo queda «Requiere autorización»; esta cola nunca usa ``allow_large``.
- Presupuesto de transferencia por sesión: limita SOLO el relleno en segundo plano
  (``low``). Al agotarse, ese relleno se pausa (``budget``) hasta que el usuario reanude,
  pero lo visible, lo que suena y lo recién incorporado (``high``/``medium``) se sigue
  leyendo sin intervención. Pausa total ante autorización caducada (``auth``) y espera
  con backoff exponencial tras varios fallos seguidos (``errors``).
- ``background = False``: solo se procesan las prioridades ``high`` y ``medium``.
- «Completar toda la biblioteca» (``complete``): solo por confirmación explícita del usuario.
  Procesa todas las pendientes sin el presupuesto de sesión, con la misma concurrencia,
  backoff y regla de autorización; se guarda en la preferencia (sobrevive a reinicios) y
  se desactiva sola al no quedar pendientes, o al cancelar.
"""
from __future__ import annotations

import heapq
import json
import itertools
import threading
import time
from collections import deque
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.models import Track
from app.services.enrichment import EnrichJob, EnrichmentManager, _Abort, fingerprint
from app.services.library.preferences import get_pref, set_pref

PRIORITIES = {"high": 0, "medium": 1, "low": 2}
LOW = PRIORITIES["low"]
PREF_KEY = "enrichment.auto"
DEFAULT_PREFS = {"enabled": True, "background": True, "complete": False,
                 # Descarga completa automática de archivos que la exigen: DESACTIVADA por defecto.
                 "auto_full": False, "auto_full_max_mb": 50, "auto_full_session_mb": 300}
_ELIGIBLE_STATES = ("pending", "enriched")


@dataclass
class AutoLimits:
    concurrency: int = 4
    session_budget: int = 512 * 1024 * 1024
    error_threshold: int = 5
    backoff_base: float = 30.0
    backoff_max: float = 600.0
    idle_exit: float = 30.0


class _Queue:
    def __init__(self, account_id: str, prefs: dict) -> None:
        self.account_id = account_id
        self.cond = threading.Condition()
        self.heap: list[tuple[int, int, str]] = []
        self.best: dict[str, int] = {}
        self.seq = itertools.count()
        self.visible: set[str] = set()
        self.enabled = bool(prefs.get("enabled", True))
        self.background = bool(prefs.get("background", True))
        self.complete = bool(prefs.get("complete", False))
        self.auto_full = bool(prefs.get("auto_full", False))
        self.auto_full_max = int(prefs.get("auto_full_max_mb", 50)) * 1024 * 1024
        self.auto_full_session = int(prefs.get("auto_full_session_mb", 300)) * 1024 * 1024
        self.auto_full_used = 0
        self.paused = False
        self.pause_reason: str | None = None  # user | budget | auth
        self.message: str | None = None
        self.backoff_until = 0.0
        self.backoff_level = 0
        self.failures_in_row = 0
        self.job = EnrichJob(account_id, [])
        self.cancel_event = threading.Event()
        self.client = None
        self.bytes_closed = 0  # bytes de clientes ya descartados (tras cancelar)
        self.budget_base = 0
        self.workers = 0
        self.active: dict[str, str] = {}  # track_id → nombre de archivo
        self.updates: deque[tuple[int, str]] = deque(maxlen=5000)
        self.update_seq = 0
        self.seeded = False
        self.stopped = False

    # Todo lo siguiente se llama con ``cond`` adquirido.
    def bytes_used(self) -> int:
        return self.bytes_closed + (self.client.media_bytes if self.client else 0)

    def push(self, track_id: str, prio: int) -> bool:
        cur = self.best.get(track_id)
        if cur is not None and cur <= prio:
            return False
        self.best[track_id] = prio
        heapq.heappush(self.heap, (prio, next(self.seq), track_id))
        return True

    def top(self) -> int | None:
        while self.heap and self.best.get(self.heap[0][2]) != self.heap[0][0]:
            heapq.heappop(self.heap)  # entrada obsoleta (se subió de prioridad o se procesó)
        return self.heap[0][0] if self.heap else None

    def ready(self) -> bool:
        if self.stopped or not self.enabled or time.monotonic() < self.backoff_until:
            return False
        top = self.top()
        if top is None:
            return False
        if self.paused and not (self.pause_reason == "budget" and top < LOW):
            return False  # la pausa por presupuesto solo detiene el segundo plano
        return top < LOW or self.background or self.complete

    def state(self) -> str:
        if not self.enabled:
            return "disabled"
        if self.paused and not (self.pause_reason == "budget" and (self.active or self.ready())):
            return "paused"
        if time.monotonic() < self.backoff_until:
            return "backoff"
        if self.active or self.ready():
            return "running"
        return "idle"


class AutoEnricher:
    def __init__(self, factory: sessionmaker[Session], client_factory, manager: EnrichmentManager, limits: AutoLimits,  # noqa: ANN001
                 globally_enabled: bool = True) -> None:
        self._factory = factory
        self._client_factory = client_factory
        self._manager = manager
        self.limits = limits
        self.globally_enabled = globally_enabled
        self._queues: dict[str, _Queue] = {}
        self._lock = threading.Lock()
        self._threads: list[threading.Thread] = []

    # --- cola por cuenta ---
    def _queue(self, account_id: str) -> _Queue:
        with self._lock:
            q = self._queues.get(account_id)
            if q is None:
                q = self._queues[account_id] = _Queue(account_id, self._load_prefs(account_id))
                if not self.globally_enabled:
                    q.enabled = False
            return q

    def _load_prefs(self, account_id: str) -> dict:
        with self._factory() as s:
            row = get_pref(s, account_id, PREF_KEY)
        if row is None:
            return dict(DEFAULT_PREFS)
        try:
            return {**DEFAULT_PREFS, **json.loads(row.value)}
        except ValueError:
            return dict(DEFAULT_PREFS)

    def _eligible(self, account_id: str, ids: list[str] | None = None, since: datetime | None = None) -> list[tuple[str, bool]]:
        """(id, reciente) de las canciones disponibles sin metadatos o con caché obsoleta."""
        q = select(Track).where(Track.account_id == account_id, Track.availability == "available",
                                Track.enrichment_state.in_(_ELIGIBLE_STATES))
        if ids is not None:
            q = q.where(Track.id.in_(ids))
        out: list[tuple[str, bool]] = []
        with self._factory() as s:
            for t in s.scalars(q.order_by(Track.added_utc.desc(), Track.modified_utc.desc())):
                if t.enrichment_state == "enriched" and t.enriched_fingerprint == fingerprint(t):
                    continue  # caché vigente: el archivo no cambió
                out.append((t.id, bool(since and t.added_utc and t.added_utc >= since)))
        return out

    def _ensure_workers(self, q: _Queue) -> None:
        while q.workers < max(1, self.limits.concurrency) and q.ready():
            q.workers += 1
            t = threading.Thread(target=self._worker, args=(q,), name=f"nezzen-auto-{q.account_id[:8]}", daemon=True)
            self._threads.append(t)
            t.start()

    def seed(self, account_id: str, recent_since: datetime | None = None) -> int:
        """Encola las pendientes (recientes → ``medium``; resto → ``low``)."""
        if not self.globally_enabled:
            return 0
        q = self._queue(account_id)
        found = self._eligible(account_id, since=recent_since)
        with q.cond:
            q.seeded = True
            n = sum(q.push(tid, PRIORITIES["medium"] if recent else LOW) for tid, recent in found)
            self._ensure_workers(q)
            q.cond.notify_all()
        return n

    def ensure_seeded(self, account_id: str) -> None:
        if not self.globally_enabled:
            return
        q = self._queue(account_id)
        if not q.seeded:
            self.seed(account_id)

    def prioritize(self, account_id: str, track_ids: list[str], level: str, visible: bool = False) -> int:
        if not self.globally_enabled:
            return 0
        q = self._queue(account_id)
        prio = PRIORITIES[level]
        found = [tid for tid, _ in self._eligible(account_id, ids=track_ids)]
        with q.cond:
            if visible:
                for old in q.visible - set(track_ids):
                    if q.best.get(old) == PRIORITIES["high"]:
                        q.best[old] = LOW  # deja de estar visible: vuelve a prioridad baja
                        heapq.heappush(q.heap, (LOW, next(q.seq), old))
                q.visible = set(track_ids)
            n = sum(q.push(tid, prio) for tid in found if tid not in q.active)
            self._ensure_workers(q)
            q.cond.notify_all()
        return n

    def pause(self, account_id: str) -> None:
        q = self._queue(account_id)
        with q.cond:
            q.paused, q.pause_reason, q.message = True, "user", None

    def resume(self, account_id: str) -> None:
        q = self._queue(account_id)
        reseed = False
        with q.cond:
            if q.pause_reason == "budget":
                q.budget_base = q.bytes_used()  # nuevo margen de transferencia, por decisión del usuario
            q.paused, q.pause_reason, q.message = False, None, None
            q.backoff_until, q.backoff_level, q.failures_in_row = 0.0, 0, 0
            reseed = not q.heap
        if reseed:
            self.seed(account_id)
        with q.cond:
            self._ensure_workers(q)
            q.cond.notify_all()

    def cancel(self, account_id: str) -> None:
        """Vacía la cola y aborta las lecturas en curso. Las canciones siguen pendientes."""
        q = self._queue(account_id)
        with q.cond:
            q.heap.clear()
            q.best.clear()
            q.visible.clear()
            q.cancel_event.set()
            if q.client is not None:
                q.bytes_closed += q.client.media_bytes
            q.client, q.cancel_event = None, threading.Event()
            q.message = "Cola cancelada. Las canciones visibles se volverán a priorizar al navegar."
            was_complete, q.complete = q.complete, False
            q.cond.notify_all()
        if was_complete:
            self._save_prefs(q)

    def configure(self, account_id: str, enabled: bool | None = None, background: bool | None = None,
                  auto_full: bool | None = None, auto_full_max_mb: int | None = None, auto_full_session_mb: int | None = None) -> dict:
        q = self._queue(account_id)
        with q.cond:
            if auto_full is not None:
                q.auto_full = auto_full
            if auto_full_max_mb is not None:
                q.auto_full_max = auto_full_max_mb * 1024 * 1024
            if auto_full_session_mb is not None:
                q.auto_full_session = auto_full_session_mb * 1024 * 1024
            if enabled is not None:
                q.enabled = enabled and self.globally_enabled
            if background is not None:
                q.background = background
            prefs = {"enabled": q.enabled, "background": q.background, "complete": q.complete}
        self._save_prefs(q)
        if q.enabled and not q.seeded:
            self.seed(account_id)
        with q.cond:
            self._ensure_workers(q)
            q.cond.notify_all()
        return prefs

    def _save_prefs(self, q: _Queue) -> None:
        with self._factory.begin() as s:
            set_pref(s, q.account_id, PREF_KEY, {"enabled": q.enabled, "background": q.background, "complete": q.complete,
                                                 "auto_full": q.auto_full, "auto_full_max_mb": q.auto_full_max // 1048576,
                                                 "auto_full_session_mb": q.auto_full_session // 1048576})

    def estimate(self, account_id: str) -> dict:
        """Estimación para «Completar toda la biblioteca»: pendientes × media leída por
        canción ya enriquecida (si aún no hay muestra, se usa un valor prudente)."""
        pending = len(self._eligible(account_id))
        with self._factory() as s:
            n, avg = s.execute(select(func.count(), func.avg(Track.metadata_bytes_read)).where(
                Track.account_id == account_id, Track.enrichment_state == "enriched", Track.metadata_bytes_read > 0)).one()
        per = int(avg) if n else None
        return {"pending": pending, "sample": int(n), "avg_bytes_per_track": per,
                "estimated_bytes": pending * per if per else None}

    def start_complete(self, account_id: str) -> None:
        """Activa «Completar toda la biblioteca» (requiere confirmación en la API)."""
        q = self._queue(account_id)
        with q.cond:
            q.complete, q.enabled = True, q.enabled or self.globally_enabled
            q.paused, q.pause_reason, q.message = False, None, None
            q.backoff_until, q.failures_in_row = 0.0, 0
        self._save_prefs(q)
        self.seed(account_id)

    def drop(self, account_id: str) -> None:
        """Al cerrar la cuenta: detiene sus trabajadores y descarta la cola."""
        with self._lock:
            q = self._queues.pop(account_id, None)
        if q is not None:
            with q.cond:
                q.stopped = True
                q.cancel_event.set()
                q.cond.notify_all()

    def shutdown(self, timeout: float = 5.0) -> None:
        for aid in list(self._queues):
            self.drop(aid)
        for t in self._threads:
            t.join(timeout)

    def wait_idle(self, account_id: str, timeout: float = 10.0) -> bool:
        deadline = time.monotonic() + timeout
        q = self._queue(account_id)
        while time.monotonic() < deadline:
            with q.cond:
                if not q.active and not q.ready():
                    return True
            time.sleep(0.01)
        return False

    # --- estado ---
    def status(self, account_id: str, since: int = 0) -> dict:
        q = self._queue(account_id)
        with self._factory() as s:
            counts = dict(s.execute(select(Track.enrichment_state, func.count()).where(
                Track.account_id == account_id, Track.availability == "available").group_by(Track.enrichment_state)).all())
            auth_bytes = s.scalar(select(func.coalesce(func.sum(Track.size_bytes), 0)).where(
                Track.account_id == account_id, Track.enrichment_state == "needs_authorization")) or 0
        finished = False
        with q.cond:
            if q.complete and not counts.get("pending") and not q.active and not q.heap:
                q.complete, finished = False, True  # biblioteca completa: vuelve al modo normal
        if finished:
            self._save_prefs(q)
        with q.cond:
            queued = {name: 0 for name in PRIORITIES}
            names = {v: k for k, v in PRIORITIES.items()}
            for p in q.best.values():
                queued[names[p]] += 1
            used = q.bytes_used()
            fresh = [tid for seq, tid in q.updates if seq > since]
            return {
                "enabled": q.enabled,
                "background": q.background,
                "complete": q.complete,
                "auto_full": {"enabled": q.auto_full, "max_mb": q.auto_full_max // 1048576, "session_mb": q.auto_full_session // 1048576,
                              "used_bytes": q.auto_full_used},
                "available": self.globally_enabled,
                "state": q.state(),
                "pause_reason": q.pause_reason,
                "message": q.message,
                "backoff_seconds": max(0, round(q.backoff_until - time.monotonic())),
                "queued": queued,
                "active": list(q.active.values()),
                "counts": {k: int(counts.get(k, 0)) for k in ("pending", "enriched", "error", "needs_authorization")},
                "needs_authorization_bytes": int(auth_bytes),
                "session": {"enriched": q.job.enriched, "failed": q.job.failed, "skipped": q.job.skipped,
                            "bytes": used, "budget": self.limits.session_budget,
                            "budget_left": max(0, self.limits.session_budget - (used - q.budget_base))},
                "cursor": q.update_seq,
                "updated_ids": list(dict.fromkeys(fresh))[-500:],
                "reset": bool(q.updates) and since < q.updates[0][0] - 1,
            }

    def _maybe_auto_full(self, q: _Queue, client, tid: str) -> str | None:  # noqa: ANN001
        """Descarga completa automática SOLO si el usuario activó la preferencia, el archivo
        cabe en el límite por archivo y queda margen en el límite por sesión."""
        if not q.auto_full:
            return None
        with self._factory() as s:
            t = s.get(Track, tid)
            size = (t.size_bytes or 0) if t is not None and t.account_id == q.account_id else 0
        if not size or size > q.auto_full_max or q.auto_full_used + size > q.auto_full_session:
            return None
        q.auto_full_used += size
        job = EnrichJob(q.account_id, [tid], allow_large=True)
        job.cancel_event = q.cancel_event
        return self._manager.process(job, client, tid)

    # --- trabajador ---
    def _client(self, q: _Queue):  # noqa: ANN202
        if q.client is None:
            q.client = self._client_factory(q.cancel_event, q.account_id)
        return q.client

    def _worker(self, q: _Queue) -> None:
        idle_since = time.monotonic()
        try:
            while True:
                with q.cond:
                    while not q.ready():
                        if q.stopped:
                            return
                        if not q.heap and not q.active and time.monotonic() - idle_since > self.limits.idle_exit:
                            return
                        q.cond.wait(timeout=0.5)
                    if (not q.complete and not q.paused and q.top() == LOW
                            and q.bytes_used() - q.budget_base >= self.limits.session_budget):
                        q.paused, q.pause_reason = True, "budget"
                        q.message = "Se alcanzó el límite de transferencia en segundo plano de esta sesión. Reanuda para continuar."
                        continue
                    prio, _, tid = heapq.heappop(q.heap)
                    q.best.pop(tid, None)
                    q.active[tid] = tid
                    client, job, cancel = self._client(q), q.job, q.cancel_event
                    job.cancel_event = cancel
                try:
                    outcome = self._manager.process(job, client, tid)
                except _Abort as exc:
                    with q.cond:
                        q.push(tid, prio)
                        q.paused, q.pause_reason, q.message = True, "auth", str(exc)
                    continue
                except Exception as exc:  # noqa: BLE001
                    outcome = "failed"
                    with q.cond:
                        q.message = f"Error inesperado: {type(exc).__name__}"
                finally:
                    with q.cond:
                        q.active.pop(tid, None)
                idle_since = time.monotonic()
                if outcome == "needs_authorization":
                    outcome = self._maybe_auto_full(q, client, tid) or outcome
                with q.cond:
                    if outcome in ("enriched", "failed", "invalid", "needs_authorization"):
                        q.update_seq += 1
                        q.updates.append((q.update_seq, tid))
                    if outcome == "failed":
                        q.failures_in_row += 1
                        if q.failures_in_row >= self.limits.error_threshold:
                            delay = min(self.limits.backoff_max, self.limits.backoff_base * 2 ** q.backoff_level)
                            q.backoff_level += 1
                            q.failures_in_row = 0
                            q.backoff_until = time.monotonic() + delay
                            q.message = f"Varios errores seguidos: se reintentará en {int(delay)} s."
                    elif outcome in ("enriched", "skipped", "invalid", "needs_authorization"):
                        q.failures_in_row, q.backoff_level = 0, 0
                    q.cond.notify_all()
        finally:
            with q.cond:
                q.workers -= 1
            self._manager._gc(q.account_id)
