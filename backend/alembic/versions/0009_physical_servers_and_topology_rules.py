"""Add physical server parent relation and network uplink/port capacity fields.

Revision ID: 0009
Revises: 0008
"""

import sqlalchemy as sa

from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "devices",
        sa.Column(
            "parent_device_id",
            sa.Integer(),
            sa.ForeignKey("devices.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column("devices", sa.Column("port_count", sa.Integer(), nullable=True))
    op.add_column(
        "devices",
        sa.Column("uplink_type", sa.String(length=16), nullable=False, server_default=""),
    )
    op.add_column(
        "devices",
        sa.Column(
            "uplink_device_id",
            sa.Integer(),
            sa.ForeignKey("devices.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column("devices", sa.Column("uplink_port_number", sa.Integer(), nullable=True))
    op.create_index("ix_devices_parent_device_id", "devices", ["parent_device_id"])
    op.create_index("ix_devices_uplink_device_id", "devices", ["uplink_device_id"])


def downgrade() -> None:
    op.drop_index("ix_devices_uplink_device_id", table_name="devices")
    op.drop_index("ix_devices_parent_device_id", table_name="devices")
    op.drop_column("devices", "uplink_port_number")
    op.drop_column("devices", "uplink_device_id")
    op.drop_column("devices", "uplink_type")
    op.drop_column("devices", "port_count")
    op.drop_column("devices", "parent_device_id")
