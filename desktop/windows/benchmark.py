"""Benchmark sintético, sin credenciales/catálogos reales. Requiere psutil solo para medir.

python desktop/windows/benchmark.py --seconds 15
El worker usa el mismo LocalServer que la bandeja. No incluye navegador ni bandeja.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))


def worker(root: Path) -> None:
    from app.core.config import Settings
    from app.local.runtime import LocalServer

    settings = Settings(
        data_dir=root, secrets_dir=root / "secrets", port=0, enrich_auto=False,
        google_client_id=None, google_client_secret=None, google_picker_api_key=None,
        google_project_number=None, community_oauth_file=root / "none.json",
        frontend_dist=ROOT / "frontend" / "dist",
    )
    with LocalServer(settings) as server:
        print(json.dumps({"url": server.url}), flush=True)
        sys.stdin.readline()


def measure(seconds: int) -> dict:
    import httpx
    import psutil

    with tempfile.TemporaryDirectory(prefix="nezzen-benchmark-") as directory:
        # No heredar configuración OAuth o bibliotecas del entorno.
        env = {k: v for k, v in os.environ.items() if not k.startswith("NEZZEN_")}
        start = time.perf_counter()
        child = subprocess.Popen([sys.executable, __file__, "--worker", directory],
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, text=True, env=env)
        try:
            # Leer readiness con timeout en hilo para evitar bloquear si falla el arranque.
            import concurrent.futures
            with concurrent.futures.ThreadPoolExecutor() as pool:
                pending = pool.submit(child.stdout.readline)
                try:
                    line = pending.result(timeout=40)
                except TimeoutError:
                    child.kill()
                    raise
            url = json.loads(line)["url"]
            startup = time.perf_counter() - start
            process = psutil.Process(child.pid)
            def snapshot():
                # Windows venv usa un redirector: medir también el Python hijo.
                members = [process, *process.children(recursive=True)]
                rss = sum(p.memory_info().rss for p in members)
                cpu = sum(t.user + t.system for p in members for t in [p.cpu_times()])
                return rss, cpu, sum(p.num_threads() for p in members)
            with httpx.Client(trust_env=False, timeout=5) as client:
                assert client.get(url).status_code == 200
                health = client.get(url + "/api/health").json()
                assert health["tracks"] == 0 and not health["sync_running"]
            _, cpu, _ = snapshot()
            started = time.perf_counter()
            samples = []
            for _ in range(seconds):
                time.sleep(1)
                samples.append(snapshot()[0])
            elapsed = time.perf_counter() - started
            _, after, threads = snapshot()
            stop = time.perf_counter()
            child.communicate("stop\n", timeout=25)
            shutdown = time.perf_counter() - stop
            with httpx.Client(trust_env=False, timeout=1) as client:
                try:
                    client.get(url)
                except (httpx.ConnectError, httpx.ConnectTimeout):
                    pass
                else:
                    raise AssertionError("El puerto sigue abierto tras cerrar")
            return {
                "platform": platform.platform(), "python": platform.python_version(),
                "scope": "backend production, empty synthetic SQLite, no browser/tray/Drive network",
                "startup_to_ready_seconds": round(startup, 3),
                "idle_seconds": seconds,
                "rss_mean_mib": round(sum(samples) / len(samples) / 1048576, 2),
                "rss_max_mib": round(max(samples) / 1048576, 2),
                "idle_cpu_percent_one_core": round(100 * (after - cpu) / elapsed, 3),
                "threads": threads, "shutdown_seconds": round(shutdown, 3),
                "exit_code": child.returncode, "port_closed": True,
            }
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--worker", type=Path)
    parser.add_argument("--seconds", type=int, default=15)
    args = parser.parse_args()
    if args.worker:
        worker(args.worker)
    elif args.seconds < 1:
        parser.error("--seconds debe ser positivo")
    else:
        print(json.dumps(measure(args.seconds), indent=2))
