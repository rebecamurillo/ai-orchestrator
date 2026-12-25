"""run.standing_rules: the answers the Operator kept for the rest of a Run (issue #99).

No stored Run has one, so the server default is the backfill.

Revision ID: 0051_run_standing_rules
Revises: 0050_chat_build_notice
Create Date: 2026-12-25
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0051_run_standing_rules"
down_revision: str | None = "0050_chat_build_notice"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "run",
        sa.Column(
            "standing_rules",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("run", "standing_rules")
