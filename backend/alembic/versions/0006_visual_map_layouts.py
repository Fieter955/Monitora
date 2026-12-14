"""Replace static image floorplans with vector map_layouts.

Revision ID: 0006
Revises: 0005
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "map_layouts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "location_id",
            sa.Integer(),
            sa.ForeignKey("locations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("canvas_width", sa.Integer(), nullable=False, server_default="1600"),
        sa.Column("canvas_height", sa.Integer(), nullable=False, server_default="1000"),
        sa.Column("grid_size", sa.Integer(), nullable=False, server_default="2"),
        sa.Column(
            "elements",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("location_id", name="uq_map_layouts_location_id"),
    )
    op.create_index("ix_map_layouts_location_id", "map_layouts", ["location_id"])
    op.drop_table("floorplans")


def downgrade() -> None:
    op.create_table(
        "floorplans",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "location_id",
            sa.Integer(),
            sa.ForeignKey("locations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("filename", sa.String(length=255), nullable=False),
        sa.Column("content_type", sa.String(length=80), nullable=False),
        sa.Column("image_data", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("location_id", name="uq_floorplans_location_id"),
    )
    op.create_index("ix_floorplans_location_id", "floorplans", ["location_id"])
    op.drop_index("ix_map_layouts_location_id", table_name="map_layouts")
    op.drop_table("map_layouts")
