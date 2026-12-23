"""Add agentic AI tool steps, chart artifacts, and pending HITL action table.

Revision ID: 0015
Revises: 0014
"""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "chat_messages",
        sa.Column("tool_steps_json", sa.Text(), nullable=False, server_default="[]"),
    )
    op.add_column(
        "chat_messages",
        sa.Column("charts_json", sa.Text(), nullable=False, server_default="[]"),
    )

    op.create_table(
        "ai_pending_actions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("session_id", sa.Integer(), nullable=False),
        sa.Column("message_id", sa.Integer(), nullable=True),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("action_kind", sa.String(length=32), nullable=False),
        sa.Column("target_category", sa.String(length=32), nullable=False),
        sa.Column("target_device_id", sa.Integer(), nullable=True),
        sa.Column("target_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("summary_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("payload_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="pending"),
        sa.Column("result_detail", sa.Text(), nullable=False, server_default=""),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["session_id"], ["chat_sessions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["message_id"], ["chat_messages.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
    )
    op.create_index("ix_ai_pending_actions_session_id", "ai_pending_actions", ["session_id"])
    op.create_index("ix_ai_pending_actions_message_id", "ai_pending_actions", ["message_id"])
    op.create_index("ix_ai_pending_actions_user_id", "ai_pending_actions", ["user_id"])
    op.create_index("ix_ai_pending_actions_status", "ai_pending_actions", ["status"])


def downgrade() -> None:
    bind = op.get_bind()
    op.drop_index("ix_ai_pending_actions_status", table_name="ai_pending_actions")
    op.drop_index("ix_ai_pending_actions_user_id", table_name="ai_pending_actions")
    op.drop_index("ix_ai_pending_actions_message_id", table_name="ai_pending_actions")
    op.drop_index("ix_ai_pending_actions_session_id", table_name="ai_pending_actions")
    op.drop_table("ai_pending_actions")

    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("chat_messages") as batch_op:
            batch_op.drop_column("charts_json")
            batch_op.drop_column("tool_steps_json")
    else:
        op.drop_column("chat_messages", "charts_json")
        op.drop_column("chat_messages", "tool_steps_json")
