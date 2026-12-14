"""Add VM web service metadata and hypervisor host to devices.

Revision ID: 0007
Revises: 0006
"""

import sqlalchemy as sa

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "devices",
        sa.Column("web_name", sa.String(length=160), nullable=False, server_default=""),
    )
    op.add_column(
        "devices",
        sa.Column("web_url", sa.String(length=500), nullable=False, server_default=""),
    )
    op.add_column(
        "devices",
        sa.Column("hypervisor_host", sa.String(length=32), nullable=False, server_default=""),
    )
    op.create_index("ix_devices_hypervisor_host", "devices", ["hypervisor_host"])


def downgrade() -> None:
    op.drop_index("ix_devices_hypervisor_host", table_name="devices")
    op.drop_column("devices", "hypervisor_host")
    op.drop_column("devices", "web_url")
    op.drop_column("devices", "web_name")
