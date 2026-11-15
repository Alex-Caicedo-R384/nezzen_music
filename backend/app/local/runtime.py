"""Ciclo de vida sin GUI, verificable con datos sintéticos también en Linux."""
from __future__ import annotations

import errno
import os
import socket
import threading
import time
from pathlib import Path
from types import TracebackType
from typing import BinaryIO

import uvicorn

from app.core.config import Settings
from app.main import create_app


class InstanceLock:
    """Bloqueo del SO: se libera incluso al morir el proceso; no borrar el archivo."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.acquired = False
        self.file: BinaryIO | None = None

    def __enter__(self) -> InstanceLock:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.file = self.path.open("a+b")
        if self.path.stat().st_size == 0:
            self.file.write(b"0")
            self.file.flush()
        self.file.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(self.file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.acquired = True
        except OSError as exc:
            if exc.errno not in (errno.EACCES, errno.EAGAIN, errno.EDEADLK):
                self.file.close()
                raise
        return self

    def __exit__(self, *_: object) -> None:
        if self.file:
            if self.acquired:
                self.file.seek(0)
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(self.file.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(self.file.fileno(), fcntl.LOCK_UN)
            self.file.close()
        self.acquired = False


class LocalServer:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.socket: socket.socket | None = None
        self.server: uvicorn.Server | None = None
        self.thread: threading.Thread | None = None
        self.startup_error: BaseException | None = None
        self.url = ""

    def _run(self) -> None:
        assert self.server is not None and self.socket is not None
        try:
            self.server.run(sockets=[self.socket])
        except BaseException as exc:
            # Uvicorn puede usar SystemExit al fallar lifespan; se comunica al
            # hilo del lanzador en vez de dejar una excepción perdida en pythonw.
            self.startup_error = exc

    def __enter__(self) -> LocalServer:
        dist = self.settings.frontend_dist
        if not (dist / "index.html").is_file() or not (dist / "assets").is_dir():
            raise FileNotFoundError("Falta frontend/dist. Ejecuta el instalador de Windows.")
        self.socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            if os.name == "nt":
                self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            # Reservar antes de migraciones: nunca tocar datos si otro servicio ocupa el puerto.
            self.socket.bind(("127.0.0.1", self.settings.port))
            self.url = f"http://127.0.0.1:{self.socket.getsockname()[1]}"
            self.server = uvicorn.Server(uvicorn.Config(
                create_app(self.settings), host="127.0.0.1", port=self.settings.port,
                loop="asyncio", http="h11", ws="none", workers=1,
                access_log=False, log_config=None, timeout_graceful_shutdown=3,
            ))
            self.thread = threading.Thread(target=self._run, name="nezzen-server", daemon=True)
            self.thread.start()
            deadline = time.monotonic() + 30
            while not self.server.started:
                if not self.thread.is_alive():
                    raise RuntimeError("No se pudo iniciar el backend. No se borraron los datos.") from self.startup_error
                if time.monotonic() >= deadline:
                    raise TimeoutError("El backend no terminó de iniciar en 30 segundos.")
                time.sleep(0.025)
            return self
        except BaseException:
            self.stop()
            raise

    def stop(self, timeout: float = 20) -> None:
        if self.server:
            self.server.should_exit = True
        if self.thread:
            self.thread.join(timeout)
        if self.socket:
            self.socket.close()
        if self.thread and self.thread.is_alive():
            raise TimeoutError("El backend no terminó de cerrar.")

    def __exit__(self, exc_type: type[BaseException] | None,
                 exc: BaseException | None, tb: TracebackType | None) -> None:
        self.stop()
