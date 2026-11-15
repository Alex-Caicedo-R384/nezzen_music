"""Caché en memoria del INICIO de las próximas canciones (no del archivo entero).

Al cambiar de canción, el navegador pide ``bytes=0-`` y tendría que esperar la primera
respuesta de Drive (0,5–1,4 s medidos). Si antes se pidió ``/prefetch``, esos primeros
bytes ya están aquí —o están llegando— y se envían al instante; el resto se encadena en la
misma respuesta. Límite estricto: pocas entradas pequeñas, por cuenta y tamaño (un archivo
modificado no reutiliza datos viejos).

Opcionalmente (``disk_dir``) los inicios ya leídos se guardan también en disco, con un tope
total: las canciones escuchadas antes arrancan sin esperar a Drive incluso tras reiniciar.
Es solo caché: se puede borrar la carpeta en cualquier momento y los fallos de disco se
ignoran (la reproducción sigue leyendo de Drive)."""
from __future__ import annotations

import os
import re
import threading
from collections import OrderedDict
from pathlib import Path

HEAD_BYTES = 1024 * 1024
MAX_ENTRIES = 16  # siguiente, anterior y las que se van a pulsar (hover)

Key = tuple[str, str, int]
_SAFE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_PRUNE_EVERY = 32  # escrituras entre revisiones del tope de disco


class Pending:
    """Precarga en curso, legible de forma progresiva: quien reproduce recibe los bytes
    según llegan de Drive, sin esperar al MB completo ni abrir otra lectura."""

    def __init__(self) -> None:
        self.buf = bytearray()
        self.done = False
        self.cond = threading.Condition()

    def append(self, chunk: bytes) -> None:
        with self.cond:
            self.buf += chunk
            self.cond.notify_all()

    def close(self) -> None:
        with self.cond:
            self.done = True
            self.cond.notify_all()

    def read_from(self, offset: int, timeout: float = 5.0) -> bytes | None:
        """Bytes nuevos desde ``offset``; b"" si terminó; None si no llegó nada a tiempo."""
        with self.cond:
            if not self.cond.wait_for(lambda: len(self.buf) > offset or self.done, timeout):
                return None
            return bytes(self.buf[offset:])


class HeadCache:
    def __init__(self, disk_dir: Path | None = None, max_disk_bytes: int = 0) -> None:
        self._data: OrderedDict[Key, bytes] = OrderedDict()
        self._lock = threading.Lock()
        self._inflight: dict[Key, Pending] = {}
        self._disk = disk_dir if disk_dir is not None and max_disk_bytes > 0 else None
        self._max_disk = max_disk_bytes
        self._writes = 0

    # --- disco (opcional) ---
    def _path(self, key: Key) -> Path | None:
        if self._disk is None or not (_SAFE.match(key[0]) and _SAFE.match(key[1])):
            return None
        return self._disk / key[0] / f"{key[1]}-{key[2]}.head"

    def _disk_has(self, key: Key) -> bool:
        path = self._path(key)
        return path is not None and path.is_file()

    def _disk_read(self, key: Key) -> bytes | None:
        path = self._path(key)
        if path is None:
            return None
        try:
            data = path.read_bytes()
            os.utime(path)  # uso reciente: es lo último que se descarta
        except OSError:
            return None
        return data if len(data) == min(key[2], HEAD_BYTES) else None  # truncado: no sirve

    def _disk_write(self, key: Key, data: bytes) -> None:
        path = self._path(key)
        if path is None or len(data) != min(key[2], HEAD_BYTES):
            return
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(f"{path.name}.{threading.get_ident()}.tmp")
            tmp.write_bytes(data)
            os.replace(tmp, path)
        except OSError:
            return
        with self._lock:
            self._writes += 1
            prune = self._writes % _PRUNE_EVERY == 0
        if prune:
            self._prune()

    def _prune(self) -> None:
        """Descarta los inicios menos usados hasta volver a caber en el tope."""
        try:
            files = [(f.stat().st_mtime, f.stat().st_size, f) for f in self._disk.glob("*/*.head")]  # type: ignore[union-attr]
        except OSError:
            return
        total = sum(size for _, size, _ in files)
        for _, size, f in sorted(files, key=lambda x: x[0]):
            if total <= self._max_disk:
                break
            try:
                f.unlink()
                total -= size
            except OSError:
                pass

    def _disk_drop(self, account_id: str, track_id: str) -> None:
        if self._disk is None or not (_SAFE.match(account_id) and _SAFE.match(track_id)):
            return
        try:
            for f in (self._disk / account_id).glob(f"{track_id}-*.head"):
                f.unlink(missing_ok=True)
        except OSError:
            pass

    def begin(self, account_id: str, track_id: str, size: int) -> Pending | None:
        """Reserva la precarga; None si ya está en caché o en curso."""
        key = (account_id, track_id, size)
        with self._lock:
            if key in self._data or key in self._inflight or self._disk_has(key):
                return None
            p = self._inflight[key] = Pending()
            return p

    def finish(self, account_id: str, track_id: str, size: int, ok: bool, expected: Pending | None = None) -> None:
        key = (account_id, track_id, size)
        with self._lock:
            if expected is not None and self._inflight.get(key) is not expected:
                return
            p = self._inflight.pop(key, None)
            if p is None:
                return
            stored = bytes(p.buf[:HEAD_BYTES]) if ok and p.buf else None
            if stored is not None:
                self._data[key] = stored
                self._data.move_to_end(key)
                while len(self._data) > MAX_ENTRIES:
                    self._data.popitem(last=False)
        p.close()
        if stored is not None:
            self._disk_write(key, stored)

    def invalidate(self, account_id: str, track_id: str) -> None:
        """Evict old bytes, including an unfinished prefetch, after an explicit edit."""
        with self._lock:
            for key in list(self._data):
                if key[:2] == (account_id, track_id):
                    del self._data[key]
            pending = [self._inflight.pop(key) for key in list(self._inflight) if key[:2] == (account_id, track_id)]
        for item in pending:
            item.close()
        self._disk_drop(account_id, track_id)

    def pending(self, account_id: str, track_id: str, size: int) -> Pending | None:
        with self._lock:
            return self._inflight.get((account_id, track_id, size))

    def get(self, account_id: str, track_id: str, size: int) -> bytes | None:
        with self._lock:
            key = (account_id, track_id, size)
            data = self._data.get(key)
            if data is not None:
                self._data.move_to_end(key)
                return data
        data = self._disk_read(key)
        if data is not None:
            self._remember(key, data)
        return data

    def _remember(self, key: Key, data: bytes) -> None:
        with self._lock:
            self._data[key] = data
            self._data.move_to_end(key)
            while len(self._data) > MAX_ENTRIES:
                self._data.popitem(last=False)

    def put(self, account_id: str, track_id: str, size: int, data: bytes) -> None:
        self._remember((account_id, track_id, size), data[:HEAD_BYTES])
        self._disk_write((account_id, track_id, size), data[:HEAD_BYTES])
