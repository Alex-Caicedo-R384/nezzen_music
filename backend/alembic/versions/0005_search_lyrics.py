"""E1/E2: género en la búsqueda global y tabla de letras

Revision ID: 0005
Revises: 0004
"""
import unicodedata

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def _norm(*parts: str | None) -> str:
    text = " ".join(p for p in parts if p).casefold()
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))


def upgrade() -> None:
    # Letras: nunca se escriben en Drive (solo lectura); las correcciones son locales.
    op.create_table(
        "lyrics",
        sa.Column("track_id", sa.String, sa.ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("account_id", sa.String, sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True),
        # embedded | lrc_file | manual | none (comprobado: no hay letras)
        sa.Column("source", sa.String, nullable=False),
        sa.Column("synced", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("content", sa.Text),
        sa.Column("offset_ms", sa.Integer, nullable=False, server_default="0"),
        # huella del archivo cuando se leyeron (invalida si el archivo cambia)
        sa.Column("fingerprint", sa.String),
        sa.Column("error", sa.String),
        sa.Column("updated_utc", sa.DateTime(timezone=True)),
    )
    # Recalcula el texto de búsqueda incluyendo el género (búsqueda global).
    conn = op.get_bind()
    rows = conn.execute(sa.text("SELECT id, title, artist, album, album_artist, genre, filename FROM tracks")).fetchall()
    conn.execute(sa.text("UPDATE tracks SET search_text = :s WHERE id = :id"),
                 [{"id": r[0], "s": _norm(r[1], r[2], r[3], r[4], r[5], r[6])} for r in rows]) if rows else None


def downgrade() -> None:
    op.drop_table("lyrics")
