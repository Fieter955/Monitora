"""Drop unique constraint on devices.name so identical device names are allowed.

Revision ID: 0012
Revises: 0011
"""

import sqlalchemy as sa

from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    for idx in inspector.get_indexes("devices"):
        if idx["name"] == "ix_devices_name":
            op.drop_index("ix_devices_name", table_name="devices")
            break

    name_unique_constraints = [
        uc
        for uc in inspector.get_unique_constraints("devices")
        if uc.get("column_names") == ["name"]
    ]
    if name_unique_constraints:
        if bind.dialect.name == "sqlite":
            # 0001_initial created an unnamed UniqueConstraint("name") on SQLite;
            # naming_convention lets batch_alter_table target and drop it during rebuild.
            with op.batch_alter_table(
                "devices",
                naming_convention={"uq": "uq_%(table_name)s_%(column_0_name)s"},
                recreate="always",
            ) as batch:
                batch.drop_constraint("uq_devices_name", type_="unique")
        else:
            for uc in name_unique_constraints:
                if uc["name"]:
                    op.drop_constraint(uc["name"], "devices", type_="unique")

    op.create_index("ix_devices_name", "devices", ["name"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_devices_name", table_name="devices")
    with op.batch_alter_table("devices") as batch:
        batch.create_unique_constraint("uq_devices_name", ["name"])
    op.create_index("ix_devices_name", "devices", ["name"], unique=True)
