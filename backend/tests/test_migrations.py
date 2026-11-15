import sqlite3

from alembic import command

from app.db.migrate import BACKEND_ROOT, upgrade_to_head


def _cfg(db):
    from alembic.config import Config

    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db}")
    return cfg


def test_upgrade_from_entrega_a_preserves_data(tmp_path):
    db = tmp_path / "a.db"
    command.upgrade(_cfg(db), "0001")
    con = sqlite3.connect(db)
    con.execute("INSERT INTO app_settings VALUES ('ui.appearance', '{\"theme\":\"dark\"}', '2026-01-01')")
    con.execute("INSERT INTO music_folders (id, path, enabled, created_utc) VALUES ('f1', '/old/Música', 1, '2026-01-01')")
    con.execute(
        "INSERT INTO tracks (id, folder_id, path, title, artist, size_bytes, enrichment_state, availability, added_utc) "
        "VALUES ('t1', 'f1', '/old/Música/Canción.mp3', 'Canción', 'Ártista', 123, 'provisional', 'available', '2026-01-01')"
    )
    con.commit()
    con.close()

    upgrade_to_head(db)

    con = sqlite3.connect(db)
    con.row_factory = sqlite3.Row
    assert con.execute("SELECT version_num FROM alembic_version").fetchone()[0] == "0005"
    f = con.execute("SELECT * FROM music_folders").fetchone()
    assert (f["source"], f["external_id"], f["name"]) == ("local_legacy", "/old/Música", "Música")
    t = con.execute("SELECT * FROM tracks").fetchone()
    assert t["title"] == "Canción" and t["artist"] == "Ártista" and t["size_bytes"] == 123
    assert (t["source"], t["filename"], t["extension"]) == ("local_legacy", "Canción.mp3", "mp3")
    assert "artista" in t["search_text"] and "cancion" in t["search_text"]
    assert con.execute("SELECT value FROM app_settings").fetchone()[0] == '{"theme":"dark"}'
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {"scans", "drive_folder_nodes", "accounts", "auth_sessions", "user_preferences"} <= tables
    assert not any(n.startswith("_") for n in tables)
    assert t["account_id"] is None and f["account_id"] is None  # heredado: sin cuenta hasta reclamarlo
    assert con.execute("PRAGMA foreign_key_check").fetchall() == []
    con.close()


def test_upgrade_is_idempotent_and_never_recreates(tmp_path):
    db = tmp_path / "b.db"
    upgrade_to_head(db)
    con = sqlite3.connect(db)
    con.execute("INSERT INTO app_settings VALUES ('library.table', '1', '2026-01-01')")
    con.commit()
    con.close()
    upgrade_to_head(db)
    con = sqlite3.connect(db)
    assert con.execute("SELECT count(*) FROM app_settings").fetchone()[0] == 1
    con.close()
