"""Add nas_storage_configs, data_archives, and archive restore tracking columns.

Revision ID: 0019
Revises: 0018
"""

import sqlalchemy as sa

from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "nas_storage_configs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("backend_type", sa.String(length=16), nullable=False, server_default="smb"),
        sa.Column("host", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("port", sa.Integer(), nullable=False, server_default="445"),
        sa.Column("share_or_bucket", sa.String(length=160), nullable=False, server_default=""),
        sa.Column(
            "base_path",
            sa.String(length=255),
            nullable=False,
            server_default="monitora-archives",
        ),
        sa.Column("username", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("credentials_encrypted", sa.Text(), nullable=False, server_default=""),
        sa.Column("use_tls", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("last_tested_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_test_ok", sa.Boolean(), nullable=True),
        sa.Column("last_test_message", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("updated_by_username", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "data_archives",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("archive_uid", sa.String(length=80), nullable=False, unique=True),
        sa.Column("kind", sa.String(length=24), nullable=False, server_default="range_archive"),
        sa.Column("label", sa.String(length=200), nullable=False, server_default=""),
        sa.Column("range_start", sa.DateTime(timezone=True), nullable=True),
        sa.Column("range_end", sa.DateTime(timezone=True), nullable=True),
        sa.Column("include_thanos", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("include_postgres", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("include_librenms", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("prune_requested", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("pruned_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "storage_location",
            sa.String(length=24),
            nullable=False,
            server_default="local_staging",
        ),
        sa.Column("remote_filename", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("sha256", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("thanos_block_ids_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("pruned_block_ids_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("postgres_counts_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("warnings_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="queued"),
        sa.Column("progress_percent", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("progress_stage", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("error_message", sa.Text(), nullable=False, server_default=""),
        sa.Column("mounted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("mounted_by_username", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("created_by_username", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_data_archives_archive_uid", "data_archives", ["archive_uid"], unique=True)
    op.create_index("ix_data_archives_kind", "data_archives", ["kind"])
    op.create_index("ix_data_archives_status", "data_archives", ["status"])

    for table_name in (
        "connectivity_outage_events",
        "ip_activity_events",
        "incident_records",
    ):
        op.add_column(
            table_name,
            sa.Column("restored_archive_uid", sa.String(length=80), nullable=True),
        )
        op.add_column(
            table_name,
            sa.Column("archive_dedup_hash", sa.String(length=64), nullable=True),
        )
        op.create_index(
            f"ix_{table_name}_restored_archive_uid",
            table_name,
            ["restored_archive_uid"],
        )
        op.create_index(
            f"ix_{table_name}_archive_dedup_hash",
            table_name,
            ["archive_dedup_hash"],
        )

    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.alter_column(
            "ip_activity_events",
            "gateway_device_id",
            existing_type=sa.Integer(),
            nullable=True,
        )
        if op.get_context().as_sql:
            op.drop_constraint(
                "ip_activity_events_gateway_device_id_fkey",
                "ip_activity_events",
                type_="foreignkey",
            )
        else:
            inspector = sa.inspect(bind)
            for fk in inspector.get_foreign_keys("ip_activity_events"):
                if fk.get("constrained_columns") == ["gateway_device_id"] and fk.get("name"):
                    op.drop_constraint(fk["name"], "ip_activity_events", type_="foreignkey")
        op.create_foreign_key(
            "fk_ip_activity_events_gateway_device_id_devices",
            "ip_activity_events",
            "devices",
            ["gateway_device_id"],
            ["id"],
            ondelete="SET NULL",
        )
    else:
        with op.batch_alter_table("ip_activity_events") as batch_op:
            batch_op.alter_column(
                "gateway_device_id",
                existing_type=sa.Integer(),
                nullable=True,
            )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.drop_constraint(
            "fk_ip_activity_events_gateway_device_id_devices",
            "ip_activity_events",
            type_="foreignkey",
        )
        op.create_foreign_key(
            "ip_activity_events_gateway_device_id_fkey",
            "ip_activity_events",
            "devices",
            ["gateway_device_id"],
            ["id"],
            ondelete="CASCADE",
        )
        op.alter_column(
            "ip_activity_events",
            "gateway_device_id",
            existing_type=sa.Integer(),
            nullable=False,
        )
    else:
        with op.batch_alter_table("ip_activity_events") as batch_op:
            batch_op.alter_column(
                "gateway_device_id",
                existing_type=sa.Integer(),
                nullable=False,
            )

    for table_name in (
        "incident_records",
        "ip_activity_events",
        "connectivity_outage_events",
    ):
        op.drop_index(f"ix_{table_name}_archive_dedup_hash", table_name=table_name)
        op.drop_index(f"ix_{table_name}_restored_archive_uid", table_name=table_name)
        op.drop_column(table_name, "archive_dedup_hash")
        op.drop_column(table_name, "restored_archive_uid")

    op.drop_index("ix_data_archives_status", table_name="data_archives")
    op.drop_index("ix_data_archives_kind", table_name="data_archives")
    op.drop_index("ix_data_archives_archive_uid", table_name="data_archives")
    op.drop_table("data_archives")
    op.drop_table("nas_storage_configs")
