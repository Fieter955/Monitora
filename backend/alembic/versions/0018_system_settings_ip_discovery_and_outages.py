"""Add system_settings, discovered_ip_endpoints, ip_activity_events, connectivity_outage_events, and network_ports IP tracking flags.

Revision ID: 0018
Revises: 0017
"""

import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "network_ports",
        sa.Column(
            "track_ip_changes",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "network_ports",
        sa.Column(
            "ip_tracking_configured",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )

    op.create_table(
        "system_settings",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "scrape_interval_seconds",
            sa.Integer(),
            nullable=False,
            server_default="15",
        ),
        sa.Column("retention_raw", sa.String(length=24), nullable=False, server_default="30d"),
        sa.Column("retention_5m", sa.String(length=24), nullable=False, server_default="180d"),
        sa.Column("retention_1h", sa.String(length=24), nullable=False, server_default="3y"),
        sa.Column(
            "db_event_retention_days",
            sa.Integer(),
            nullable=False,
            server_default="365",
        ),
        sa.Column(
            "telegram_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "telegram_bot_token_encrypted",
            sa.Text(),
            nullable=False,
            server_default="",
        ),
        sa.Column("telegram_chat_id", sa.String(length=120), nullable=False, server_default=""),
        sa.Column(
            "telegram_cooldown_minutes",
            sa.Integer(),
            nullable=False,
            server_default="15",
        ),
        sa.Column(
            "telegram_notify_isp",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.Column(
            "telegram_notify_incidents",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.Column(
            "telegram_notify_ip_changes",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column("updated_by_username", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "discovered_ip_endpoints",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "gateway_device_id",
            sa.Integer(),
            sa.ForeignKey("devices.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "port_id",
            sa.Integer(),
            sa.ForeignKey("network_ports.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("if_index", sa.Integer(), nullable=True),
        sa.Column("if_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column(
            "downstream_device_id",
            sa.Integer(),
            sa.ForeignKey("devices.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "downstream_device_name",
            sa.String(length=160),
            nullable=False,
            server_default="",
        ),
        sa.Column(
            "matched_device_id",
            sa.Integer(),
            sa.ForeignKey("devices.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("ip_address", sa.String(length=64), nullable=False),
        sa.Column("mac_address", sa.String(length=40), nullable=False, server_default=""),
        sa.Column("mac_vendor", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="online"),
        sa.Column("consecutive_misses", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_disconnected_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint(
            "gateway_device_id",
            "ip_address",
            name="uq_discovered_ip_gateway_addr",
        ),
    )
    op.create_index(
        "ix_discovered_ip_endpoints_gateway_device_id",
        "discovered_ip_endpoints",
        ["gateway_device_id"],
    )
    op.create_index(
        "ix_discovered_ip_endpoints_port_id",
        "discovered_ip_endpoints",
        ["port_id"],
    )
    op.create_index(
        "ix_discovered_ip_endpoints_ip_address",
        "discovered_ip_endpoints",
        ["ip_address"],
    )
    op.create_index(
        "ix_discovered_ip_endpoints_status",
        "discovered_ip_endpoints",
        ["status"],
    )

    op.create_table(
        "ip_activity_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "endpoint_id",
            sa.Integer(),
            sa.ForeignKey("discovered_ip_endpoints.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "gateway_device_id",
            sa.Integer(),
            sa.ForeignKey("devices.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("gateway_device_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("port_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column(
            "downstream_device_name",
            sa.String(length=160),
            nullable=False,
            server_default="",
        ),
        sa.Column("ip_address", sa.String(length=64), nullable=False),
        sa.Column("mac_address", sa.String(length=40), nullable=False, server_default=""),
        sa.Column("mac_vendor", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("matched_device_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("event_type", sa.String(length=24), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("offline_duration_seconds", sa.Integer(), nullable=True),
        sa.Column("detail", sa.String(length=255), nullable=False, server_default=""),
    )
    op.create_index("ix_ip_activity_events_endpoint_id", "ip_activity_events", ["endpoint_id"])
    op.create_index(
        "ix_ip_activity_events_gateway_device_id",
        "ip_activity_events",
        ["gateway_device_id"],
    )
    op.create_index("ix_ip_activity_events_ip_address", "ip_activity_events", ["ip_address"])
    op.create_index("ix_ip_activity_events_event_type", "ip_activity_events", ["event_type"])
    op.create_index("ix_ip_activity_events_occurred_at", "ip_activity_events", ["occurred_at"])

    op.create_table(
        "connectivity_outage_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("scope", sa.String(length=16), nullable=False),
        sa.Column(
            "device_id",
            sa.Integer(),
            sa.ForeignKey("devices.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("device_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("interface_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("cause_code", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("summary", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="open"),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("duration_seconds", sa.Integer(), nullable=True),
    )
    op.create_index("ix_connectivity_outage_events_scope", "connectivity_outage_events", ["scope"])
    op.create_index(
        "ix_connectivity_outage_events_device_id",
        "connectivity_outage_events",
        ["device_id"],
    )
    op.create_index(
        "ix_connectivity_outage_events_status",
        "connectivity_outage_events",
        ["status"],
    )
    op.create_index(
        "ix_connectivity_outage_events_started_at",
        "connectivity_outage_events",
        ["started_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_connectivity_outage_events_started_at", table_name="connectivity_outage_events")
    op.drop_index("ix_connectivity_outage_events_status", table_name="connectivity_outage_events")
    op.drop_index("ix_connectivity_outage_events_device_id", table_name="connectivity_outage_events")
    op.drop_index("ix_connectivity_outage_events_scope", table_name="connectivity_outage_events")
    op.drop_table("connectivity_outage_events")

    op.drop_index("ix_ip_activity_events_occurred_at", table_name="ip_activity_events")
    op.drop_index("ix_ip_activity_events_event_type", table_name="ip_activity_events")
    op.drop_index("ix_ip_activity_events_ip_address", table_name="ip_activity_events")
    op.drop_index("ix_ip_activity_events_gateway_device_id", table_name="ip_activity_events")
    op.drop_index("ix_ip_activity_events_endpoint_id", table_name="ip_activity_events")
    op.drop_table("ip_activity_events")

    op.drop_index("ix_discovered_ip_endpoints_status", table_name="discovered_ip_endpoints")
    op.drop_index("ix_discovered_ip_endpoints_ip_address", table_name="discovered_ip_endpoints")
    op.drop_index("ix_discovered_ip_endpoints_port_id", table_name="discovered_ip_endpoints")
    op.drop_index(
        "ix_discovered_ip_endpoints_gateway_device_id",
        table_name="discovered_ip_endpoints",
    )
    op.drop_table("discovered_ip_endpoints")

    op.drop_table("system_settings")

    op.drop_column("network_ports", "ip_tracking_configured")
    op.drop_column("network_ports", "track_ip_changes")
