"""Aplica migraciones Alembic programáticamente al arrancar."""
from pathlib import Path

from alembic import command
from alembic.config import Config

BACKEND_ROOT = Path(__file__).resolve().parents[2]


def upgrade_to_head(db_path: Path) -> None:
    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path.as_posix()}")
    db_path.parent.mkdir(parents=True, exist_ok=True)
    command.upgrade(cfg, "head")


if __name__ == "__main__":  # python -m app.db.migrate  (arranque Docker)
    import sys

    from app.core.config import get_settings

    path = get_settings().database_path
    try:
        upgrade_to_head(path)
    except Exception as exc:  # noqa: BLE001
        print(f"[nezzen] ERROR aplicando migraciones en {path}: {type(exc).__name__}: {exc}", file=sys.stderr)
        print("[nezzen] La base NO se borró ni recreó. Revisa el error antes de reintentar.", file=sys.stderr)
        sys.exit(1)
    print(f"[nezzen] Migraciones aplicadas: {path}")
