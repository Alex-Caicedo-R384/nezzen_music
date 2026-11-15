"""Entrega C: metadatos completos, portadas y huella de enriquecimiento

Revision ID: 0004
Revises: 0003
"""
import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("tracks") as b:
        b.add_column(sa.Column("track_number", sa.Integer))
        b.add_column(sa.Column("track_total", sa.Integer))
        b.add_column(sa.Column("disc_number", sa.Integer))
        b.add_column(sa.Column("disc_total", sa.Integer))
        b.add_column(sa.Column("bits_per_sample", sa.Integer))
        b.add_column(sa.Column("channels", sa.Integer))
        b.add_column(sa.Column("codec", sa.String))
        # El título viene de etiquetas reales (True) o del nombre de archivo (False)
        b.add_column(sa.Column("title_from_tags", sa.Boolean, nullable=False, server_default=sa.false()))
        # sha256 de la imagen incrustada (caché direccionada por contenido)
        b.add_column(sa.Column("artwork_hash", sa.String))
        # Huella del archivo al enriquecer: md5 de Drive, o tamaño+fecha si no hay md5
        b.add_column(sa.Column("enriched_fingerprint", sa.String))
        b.add_column(sa.Column("enriched_utc", sa.DateTime(timezone=True)))
        b.add_column(sa.Column("metadata_bytes_read", sa.BigInteger))
    op.create_index("ix_tracks_track_number", "tracks", ["track_number"])
    op.create_index("ix_tracks_artwork_hash", "tracks", ["artwork_hash"])


def downgrade() -> None:
    op.drop_index("ix_tracks_artwork_hash", "tracks")
    op.drop_index("ix_tracks_track_number", "tracks")
    with op.batch_alter_table("tracks") as b:
        for c in ("track_number", "track_total", "disc_number", "disc_total", "bits_per_sample", "channels", "codec",
                  "title_from_tags", "artwork_hash", "enriched_fingerprint", "enriched_utc", "metadata_bytes_read"):
            b.drop_column(c)
