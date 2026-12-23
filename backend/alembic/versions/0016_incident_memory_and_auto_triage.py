"""Add incident_records table for proactive auto-triage and post-mortem memory.

Revision ID: 0016
Revises: 0015
"""

import sqlalchemy as sa
from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "incident_records",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("fingerprint", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="open"),
        sa.Column("severity", sa.String(length=20), nullable=False, server_default="warning"),
        sa.Column("title", sa.String(length=240), nullable=False),
        sa.Column("root_device_id", sa.Integer(), nullable=True),
        sa.Column("root_device_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("root_device_kind", sa.String(length=40), nullable=False, server_default=""),
        sa.Column("location_path", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("uplink_summary", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("alert_codes_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("downstream_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("downstream_summary_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("auto_probe_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("triage_verdict", sa.Text(), nullable=False, server_default=""),
        sa.Column("stock_hint_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("root_cause_category", sa.String(length=40), nullable=False, server_default=""),
        sa.Column("resolution_notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("resolved_by_id", sa.Integer(), nullable=True),
        sa.Column("resolved_by_username", sa.String(length=80), nullable=False, server_default=""),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("duration_seconds", sa.Integer(), nullable=True),
        sa.Column("last_probed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("telegram_notified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("telegram_resolved_notified_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["root_device_id"], ["devices.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["resolved_by_id"], ["users.id"], ondelete="SET NULL"),
    )
    op.create_index("ix_incident_records_fingerprint", "incident_records", ["fingerprint"])
    op.create_index("ix_incident_records_status", "incident_records", ["status"])
    op.create_index("ix_incident_records_root_device_id", "incident_records", ["root_device_id"])
    op.create_index("ix_incident_records_started_at", "incident_records", ["started_at"])


def downgrade() -> None:
    op.drop_index("ix_incident_records_started_at", table_name="incident_records")
    op.drop_index("ix_incident_records_root_device_id", table_name="incident_records")
    op.drop_index("ix_incident_records_status", table_name="incident_records")
    op.drop_index("ix_incident_records_fingerprint", table_name="incident_records")
    op.drop_table("incident_records")
