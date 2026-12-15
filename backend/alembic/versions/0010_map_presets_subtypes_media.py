"""Add location subtype, uplink/link media, and map_element_presets table.

Revision ID: 0010
Revises: 0009
"""

import sqlalchemy as sa

from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "locations",
        sa.Column("subtype", sa.String(length=20), nullable=False, server_default=""),
    )
    op.add_column(
        "devices",
        sa.Column("uplink_media", sa.String(length=12), nullable=False, server_default="lan"),
    )
    op.add_column(
        "network_links",
        sa.Column("media", sa.String(length=12), nullable=False, server_default="lan"),
    )
    op.create_table(
        "map_element_presets",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("scope", sa.String(length=10), nullable=False),
        sa.Column("label", sa.String(length=80), nullable=False),
        sa.Column("color", sa.String(length=20), nullable=False, server_default="blue"),
        sa.Column("width", sa.Float(), nullable=False),
        sa.Column("height", sa.Float(), nullable=False),
        sa.Column("image_mime", sa.String(length=40), nullable=True),
        sa.Column("image_data", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("scope", "label", name="uq_map_preset_scope_label"),
    )
    op.create_index("ix_map_element_presets_scope", "map_element_presets", ["scope"])


def downgrade() -> None:
    op.drop_index("ix_map_element_presets_scope", table_name="map_element_presets")
    op.drop_table("map_element_presets")
    op.drop_column("network_links", "media")
    op.drop_column("devices", "uplink_media")
    op.drop_column("locations", "subtype")
