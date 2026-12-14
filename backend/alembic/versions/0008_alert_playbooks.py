"""Add alert problem playbooks and resolution history tables.

Revision ID: 0008
Revises: 0007
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "alert_problem_types",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("alert_code", sa.String(length=120), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False, server_default="other"),
        sa.Column(
            "default_severity", sa.String(length=20), nullable=False, server_default="warning"
        ),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_alert_problem_types_alert_code", "alert_problem_types", ["alert_code"], unique=True
    )
    op.create_index("ix_alert_problem_types_category", "alert_problem_types", ["category"])

    op.create_table(
        "alert_resolution_options",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "problem_type_id",
            sa.Integer(),
            sa.ForeignKey("alert_problem_types.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=240), nullable=False),
        sa.Column("steps", sa.Text(), nullable=False, server_default=""),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_alert_resolution_options_problem_type_id",
        "alert_resolution_options",
        ["problem_type_id"],
    )

    op.create_table(
        "alert_resolutions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("alert_fingerprint", sa.String(length=255), nullable=False),
        sa.Column("alert_code", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("alert_name", sa.String(length=200), nullable=False),
        sa.Column("severity", sa.String(length=32), nullable=False, server_default="warning"),
        sa.Column("instance", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("target_label", sa.String(length=255), nullable=False, server_default=""),
        sa.Column(
            "device_id",
            sa.Integer(),
            sa.ForeignKey("devices.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "problem_type_id",
            sa.Integer(),
            sa.ForeignKey("alert_problem_types.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "selected_options",
            sa.JSON().with_variant(postgresql.JSONB(), "postgresql"),
            nullable=False,
        ),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "resolved_by_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("resolved_by_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_alert_resolutions_alert_fingerprint", "alert_resolutions", ["alert_fingerprint"]
    )
    op.create_index("ix_alert_resolutions_alert_code", "alert_resolutions", ["alert_code"])
    op.create_index("ix_alert_resolutions_device_id", "alert_resolutions", ["device_id"])
    op.create_index("ix_alert_resolutions_resolved_at", "alert_resolutions", ["resolved_at"])


def downgrade() -> None:
    op.drop_index("ix_alert_resolutions_resolved_at", table_name="alert_resolutions")
    op.drop_index("ix_alert_resolutions_device_id", table_name="alert_resolutions")
    op.drop_index("ix_alert_resolutions_alert_code", table_name="alert_resolutions")
    op.drop_index("ix_alert_resolutions_alert_fingerprint", table_name="alert_resolutions")
    op.drop_table("alert_resolutions")

    op.drop_index(
        "ix_alert_resolution_options_problem_type_id", table_name="alert_resolution_options"
    )
    op.drop_table("alert_resolution_options")

    op.drop_index("ix_alert_problem_types_category", table_name="alert_problem_types")
    op.drop_index("ix_alert_problem_types_alert_code", table_name="alert_problem_types")
    op.drop_table("alert_problem_types")
