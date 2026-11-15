"""Entrada pythonw: sin consola, sin secretos ni URLs OAuth en logs."""
import ctypes
import logging
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "backend"))

# pythonw deja stdout/stderr en None; algunas dependencias esperan un stream.
sys.stdout = sys.stderr = open(os.devnull, "w", encoding="utf-8")
logging.disable(logging.CRITICAL)
status = 0
try:
    from app.local.desktop import run
    run()
except BaseException as exc:
    status = 1
    # No mostrar str(exc): la validación de configuración podría incluir secretos.
    ctypes.windll.user32.MessageBoxW(
        None,
        "No se pudo iniciar o cerrar Nezzen Music (" + type(exc).__name__ + ").\n"
        "Comprueba la instalación, settings.env y que el puerto 8765 esté libre.\n"
        "Tus datos se conservan. Consulta docs/WINDOWS_LOCAL.md.",
        "Nezzen Music", 0x10,
    )
finally:
    # También termina los threads pendientes del backend tras el cierre graceful.
    os._exit(status)
