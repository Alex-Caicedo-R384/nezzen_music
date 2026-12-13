"""Favoritos, playlists y reproducciones por cuenta.

Revision ID: 0006
Revises: 0005
"""
import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "favorite_tracks",
        sa.Column("account_id", sa.String, sa.ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("track_id", sa.String, sa.ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("created_utc", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "playlists",
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("account_id", sa.String, sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String, nullable=False),
        sa.Column("created_utc", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_utc", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_playlists_account_id", "playlists", ["account_id"])
    op.create_table(
        "playlist_tracks",
        sa.Column("playlist_id", sa.String, sa.ForeignKey("playlists.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("track_id", sa.String, sa.ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("position", sa.Integer, nullable=False),
    )
    op.create_index("ix_playlist_tracks_order", "playlist_tracks", ["playlist_id", "position"])
    op.create_table(
        "track_play_stats",
        sa.Column("account_id", sa.String, sa.ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("track_id", sa.String, sa.ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("play_count", sa.Integer, nullable=False, server_default="0"),
        sa.Column("last_played_utc", sa.DateTime(timezone=True)),
    )


def downgrade() -> None:
    op.drop_table("track_play_stats")
    op.drop_index("ix_playlist_tracks_order", "playlist_tracks")
    op.drop_table("playlist_tracks")
    op.drop_index("ix_playlists_account_id", "playlists")
    op.drop_table("playlists")
    op.drop_table("favorite_tracks")
