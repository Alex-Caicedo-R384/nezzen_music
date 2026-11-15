"""Bandeja Windows. Salir termina este proceso y, por tanto, su único backend."""
from __future__ import annotations

import os
import threading
import time
import webbrowser

import httpx

from app.core.config import APP_VERSION
from app.local.config import local_settings
from app.local.runtime import InstanceLock, LocalServer


def open_existing(url: str, timeout: float = 35) -> None:
    deadline = time.monotonic() + timeout
    with httpx.Client(trust_env=False, timeout=1) as client:
        while time.monotonic() < deadline:
            try:
                response = client.get(url + "/api/health")
                data = response.json()
                if response.status_code == 200 and data.get("version") == APP_VERSION and data.get("status") == "ok":
                    webbrowser.open(url)
                    return
            except (httpx.HTTPError, ValueError):
                pass
            time.sleep(0.2)
    raise TimeoutError("La instancia existente no está lista; espera su cierre antes de abrir de nuevo.")


def tray_image():
    from PIL import Image, ImageDraw

    image = Image.new("RGBA", (64, 64), (18, 22, 30, 255))
    draw = ImageDraw.Draw(image)
    draw.line([(16, 46), (16, 18), (48, 46), (48, 18)], fill=(118, 222, 200), width=7)
    return image


def run() -> None:
    import pystray

    settings = local_settings()
    with InstanceLock(settings.data_dir / "instance.lock") as lock:
        if not lock.acquired:
            open_existing(settings.frontend_url)
            return
        runtime = LocalServer(settings)
        try:
            runtime.__enter__()

            def open_window(icon=None, item=None):
                webbrowser.open(runtime.url)

            def exit_app(icon, item):
                icon.stop()

            icon = pystray.Icon("NezzenMusic", tray_image(), "Nezzen Music", menu=pystray.Menu(
                pystray.MenuItem("Abrir", open_window, default=True),
                pystray.MenuItem("Salir", exit_app),
            ))

            def ready(icon):
                icon.visible = True
                open_window()

            icon.run(setup=ready)
        finally:
            # Acotar también lectores de red / threads de terceros bloqueados.
            # No se mata ningún proceso ajeno. SQLite conserva su recuperación WAL.
            watchdog = threading.Timer(25, lambda: os._exit(1))
            watchdog.daemon = True
            watchdog.start()
            runtime.stop()
            watchdog.cancel()
            # El lanzador ejecutable sale tras volver; no quedan workers huérfanos.
