"""chat_build_notice: the claim on posting one initiative build Run's `Build started` line to
its Project's chat channel, keyed by the Run and going with it. The upgrade writes no row.

Revision ID: 0050_chat_build_notice
Revises: 0049_attempt_verdict
Create Date: 2026-12-18
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0050_chat_build_notice"
down_revision: str | None = "0049_attempt_verdict"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None

TABLE = "chat_build_notice"


def upgrade() -> None:
    op.create_table(
        TABLE,
        sa.Column("run_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("error", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["run_id"], ["run.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("run_id"),
    )


def downgrade() -> None:
    op.drop_table(TABLE)
