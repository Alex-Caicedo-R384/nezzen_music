"""Cuentas, sesiones y biblioteca aislada por cuenta

Revision ID: 0003
Revises: 0002

Los datos existentes quedan con ``account_id = NULL`` ("heredados"): no son visibles para
ninguna cuenta. Solo se asignan a la primera cuenta cuyo correo coincide con el del token
heredado de la Entrega B (ver ``services/auth/accounts.py::claim_legacy``).
``drive_folder_nodes`` es una caché derivable: se recrea vacía (la próxima sincronización
completa la reconstruye).
"""
import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "accounts",
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("google_permission_id", sa.String, nullable=False, unique=True),
        sa.Column("email", sa.String),
        sa.Column("display_name", sa.String),
        sa.Column("client_profile", sa.String, nullable=False),
        sa.Column("access_mode", sa.String, nullable=False),
        sa.Column("granted_scope", sa.String, nullable=False, server_default=""),
        sa.Column("changes_token", sa.String),
        sa.Column("connected", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("created_utc", TS),
        sa.Column("last_login_utc", TS),
    )
    op.create_table(
        "auth_sessions",
        sa.Column("token_hash", sa.String, primary_key=True),
        sa.Column("account_id", sa.String, sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_utc", TS),
        sa.Column("expires_utc", TS, nullable=False),
        sa.Column("last_seen_utc", TS),
    )
    op.create_index("ix_auth_sessions_account_id", "auth_sessions", ["account_id"])
    op.create_table(
        "user_preferences",
        sa.Column("account_id", sa.String, sa.ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("key", sa.String, primary_key=True),
        sa.Column("value", sa.String, nullable=False),
        sa.Column("updated_utc", TS),
    )

    with op.batch_alter_table("music_folders", recreate="always") as b:
        b.add_column(sa.Column("account_id", sa.String))
        b.add_column(sa.Column("kind", sa.String, nullable=False, server_default="folder"))
        b.drop_constraint("uq_music_folders_source_external", type_="unique")
        b.create_unique_constraint("uq_music_folders_account_source_external", ["account_id", "source", "external_id"])
        b.create_foreign_key("fk_music_folders_account", "accounts", ["account_id"], ["id"], ondelete="CASCADE")
    op.create_index("ix_music_folders_account_id", "music_folders", ["account_id"])

    with op.batch_alter_table("tracks", recreate="always") as b:
        b.add_column(sa.Column("account_id", sa.String))
        b.drop_constraint("uq_tracks_source_external", type_="unique")
        b.create_unique_constraint("uq_tracks_account_source_external", ["account_id", "source", "external_id"])
        b.create_foreign_key("fk_tracks_account", "accounts", ["account_id"], ["id"], ondelete="CASCADE")
    op.create_index("ix_tracks_account_id", "tracks", ["account_id"])

    with op.batch_alter_table("scans", recreate="always") as b:
        b.add_column(sa.Column("account_id", sa.String))
        b.create_foreign_key("fk_scans_account", "accounts", ["account_id"], ["id"], ondelete="CASCADE")
    op.create_index("ix_scans_account_id", "scans", ["account_id"])

    op.drop_index("ix_drive_folder_nodes_root_id", "drive_folder_nodes")
    op.drop_table("drive_folder_nodes")
    op.create_table(
        "drive_folder_nodes",
        sa.Column("account_id", sa.String, sa.ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("external_id", sa.String, primary_key=True),
        sa.Column("root_id", sa.String, sa.ForeignKey("music_folders.id", ondelete="CASCADE"), nullable=False),
        sa.Column("parent_external_id", sa.String),
        sa.Column("name", sa.String, nullable=False),
        sa.Column("path", sa.String, nullable=False),
    )
    op.create_index("ix_drive_folder_nodes_root_id", "drive_folder_nodes", ["root_id"])
    # El token de cambios global de la Entrega B pertenecía al flujo sin cuentas.
    op.execute("DELETE FROM app_settings WHERE key = 'drive.changes_token'")


def downgrade() -> None:
    raise NotImplementedError("Restaurar desde copia de seguridad del volumen.")
