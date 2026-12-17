"""Add alert_validations table and migrate web playbooks to other.

Revision ID: 0013
Revises: 0012
"""

import sqlalchemy as sa

from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "alert_validations",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("alert_code", sa.String(length=120), nullable=False),
        sa.Column("instance", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("device_id", sa.Integer(), nullable=True),
        sa.Column("device_name", sa.String(length=200), nullable=False, server_default=""),
        sa.Column("match_summary", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("action_taken", sa.String(length=64), nullable=False, server_default="mark_normal"),
        sa.Column("reason", sa.Text(), nullable=False, server_default=""),
        sa.Column("validated_by_id", sa.Integer(), nullable=True),
        sa.Column("validated_by_username", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("validated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.ForeignKeyConstraint(["device_id"], ["devices.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["validated_by_id"], ["users.id"], ondelete="SET NULL"),
    )
    op.create_index("ix_alert_validations_alert_code", "alert_validations", ["alert_code"])
    op.create_index("ix_alert_validations_instance", "alert_validations", ["instance"])
    op.create_index("ix_alert_validations_device_id", "alert_validations", ["device_id"])
    op.create_index("ix_alert_validations_is_active", "alert_validations", ["is_active"])

    op.execute("UPDATE alert_problem_types SET category = 'other' WHERE category = 'web'")


def downgrade() -> None:
    op.drop_index("ix_alert_validations_is_active", table_name="alert_validations")
    op.drop_index("ix_alert_validations_device_id", table_name="alert_validations")
    op.drop_index("ix_alert_validations_instance", table_name="alert_validations")
    op.drop_index("ix_alert_validations_alert_code", table_name="alert_validations")
    op.drop_table("alert_validations")
