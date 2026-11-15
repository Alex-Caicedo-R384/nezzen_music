"""Entrega B: biblioteca persistente sobre Google Drive, escaneos y estados

Revision ID: 0002
Revises: 0001

SQLite no permite alterar restricciones UNIQUE sin nombre de 0001, así que
``music_folders`` y ``tracks`` se reconstruyen copiando los datos. Los registros de la
Entrega A (rutas locales) se conservan con ``source='local_legacy'``.
"""
import os
import unicodedata

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

TS = sa.DateTime(timezone=True)


def _norm(text: str) -> str:
    d = unicodedata.normalize("NFKD", text.casefold())
    return "".join(c for c in d if not unicodedata.combining(c))


def upgrade() -> None:
    conn = op.get_bind()
    op.rename_table("tracks", "_tracks_0001")
    op.rename_table("music_folders", "_music_folders_0001")
    op.execute("DROP INDEX IF EXISTS ix_tracks_folder_id")

    op.create_table(
        "music_folders",
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("source", sa.String, nullable=False, server_default="google_drive"),
        sa.Column("external_id", sa.String, nullable=False),
        sa.Column("name", sa.String, nullable=False),
        sa.Column("path", sa.String, nullable=False),
        sa.Column("enabled", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("status", sa.String, nullable=False, server_default="unknown"),
        sa.Column("status_checked_utc", TS),
        sa.Column("last_scan_utc", TS),
        sa.Column("last_scan_status", sa.String),
        sa.Column("created_utc", TS),
        sa.Column("updated_utc", TS),
        sa.UniqueConstraint("source", "external_id", name="uq_music_folders_source_external"),
    )
    op.create_table(
        "tracks",
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("folder_id", sa.String, sa.ForeignKey("music_folders.id"), nullable=False),
        sa.Column("source", sa.String, nullable=False, server_default="google_drive"),
        sa.Column("external_id", sa.String, nullable=False),
        sa.Column("parent_external_id", sa.String),
        sa.Column("path", sa.String, nullable=False),
        sa.Column("filename", sa.String, nullable=False, server_default=""),
        sa.Column("extension", sa.String, nullable=False, server_default=""),
        sa.Column("mime_type", sa.String),
        sa.Column("title", sa.String, nullable=False),
        sa.Column("artist", sa.String),
        sa.Column("album_artist", sa.String),
        sa.Column("album", sa.String),
        sa.Column("genre", sa.String),
        sa.Column("year", sa.Integer),
        sa.Column("duration_ms", sa.Integer),
        sa.Column("bitrate_kbps", sa.Integer),
        sa.Column("sample_rate_hz", sa.Integer),
        sa.Column("artwork_state", sa.String, nullable=False, server_default="pending"),
        sa.Column("size_bytes", sa.BigInteger),
        sa.Column("md5_checksum", sa.String),
        sa.Column("sha256_checksum", sa.String),
        sa.Column("modified_utc", TS),
        sa.Column("added_utc", TS),
        sa.Column("updated_utc", TS),
        sa.Column("last_seen_utc", TS),
        sa.Column("enrichment_state", sa.String, nullable=False, server_default="pending"),
        sa.Column("metadata_error", sa.Text),
        sa.Column("availability", sa.String, nullable=False, server_default="available"),
        sa.Column("sync_state", sa.String, nullable=False, server_default="synced"),
        sa.Column("missing_since_utc", TS),
        sa.Column("search_text", sa.String, nullable=False, server_default=""),
        sa.UniqueConstraint("source", "external_id", name="uq_tracks_source_external"),
    )

    for f in conn.execute(sa.text("SELECT id, path, enabled, last_scan_utc, created_utc FROM _music_folders_0001")).fetchall():
        conn.execute(
            sa.text(
                "INSERT INTO music_folders (id, source, external_id, name, path, enabled, status, last_scan_utc, created_utc, updated_utc) "
                "VALUES (:id, 'local_legacy', :p, :n, :p, :e, 'unknown', :l, :c, :c)"
            ),
            {"id": f.id, "p": f.path, "n": os.path.basename(f.path.rstrip("/\\")) or f.path, "e": f.enabled, "l": f.last_scan_utc, "c": f.created_utc},
        )
    cols = "id, folder_id, path, title, artist, album_artist, album, genre, year, duration_ms, size_bytes, modified_utc, added_utc, enrichment_state, availability"
    for r in conn.execute(sa.text(f"SELECT {cols} FROM _tracks_0001")).fetchall():
        name = os.path.basename(r.path.replace("\\", "/"))
        ext = os.path.splitext(name)[1].lstrip(".").lower()
        conn.execute(
            sa.text(
                f"INSERT INTO tracks ({cols}, source, external_id, filename, extension, search_text, updated_utc) "
                "VALUES (:id, :folder_id, :path, :title, :artist, :album_artist, :album, :genre, :year, :duration_ms, :size_bytes, "
                ":modified_utc, :added_utc, :enrichment_state, :availability, 'local_legacy', :path, :fn, :ext, :st, :added_utc)"
            ),
            {**r._mapping, "fn": name, "ext": ext, "st": _norm(" ".join(x for x in (r.title, r.artist, r.album, name) if x))},
        )
    op.drop_table("_tracks_0001")
    op.drop_table("_music_folders_0001")

    op.create_table(
        "drive_folder_nodes",
        sa.Column("external_id", sa.String, primary_key=True),
        sa.Column("root_id", sa.String, sa.ForeignKey("music_folders.id", ondelete="CASCADE"), nullable=False),
        sa.Column("parent_external_id", sa.String),
        sa.Column("name", sa.String, nullable=False),
        sa.Column("path", sa.String, nullable=False),
    )
    op.create_index("ix_drive_folder_nodes_root_id", "drive_folder_nodes", ["root_id"])

    op.create_table(
        "scans",
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("folder_id", sa.String, sa.ForeignKey("music_folders.id", ondelete="SET NULL")),
        sa.Column("mode", sa.String, nullable=False, server_default="full"),
        sa.Column("status", sa.String, nullable=False, server_default="running"),
        sa.Column("started_utc", TS),
        sa.Column("finished_utc", TS),
        *[sa.Column(c, sa.Integer, nullable=False, server_default="0") for c in (
            "files_seen", "files_added", "files_updated", "files_unchanged", "files_missing", "api_calls", "errors_count")],
        sa.Column("errors_json", sa.Text),
        sa.Column("message", sa.Text),
    )
    op.create_index("ix_scans_folder_id", "scans", ["folder_id"])

    op.create_index("ix_tracks_folder_id", "tracks", ["folder_id"])
    op.create_index("ix_tracks_parent_external_id", "tracks", ["parent_external_id"])
    for col in ("modified_utc", "added_utc", "duration_ms", "extension", "availability", "enrichment_state", "year", "size_bytes"):
        op.create_index(f"ix_tracks_{col}", "tracks", [col])
    for col in ("title", "artist", "album", "genre"):
        op.execute(f"CREATE INDEX ix_tracks_{col}_nocase ON tracks ({col} COLLATE NOCASE)")


def downgrade() -> None:
    raise NotImplementedError("La 0002 reestructura la biblioteca; restaurar desde copia de seguridad.")
