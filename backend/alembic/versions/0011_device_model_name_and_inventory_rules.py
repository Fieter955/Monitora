"""Add device model_name column for stock grouping and anti-redundancy.

Revision ID: 0011
Revises: 0010
"""

import sqlalchemy as sa

from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "devices",
        sa.Column("model_name", sa.String(length=160), nullable=False, server_default=""),
    )
    op.create_index("ix_devices_model_name", "devices", ["model_name"])


def downgrade() -> None:
    op.drop_index("ix_devices_model_name", table_name="devices")
    op.drop_column("devices", "model_name")
