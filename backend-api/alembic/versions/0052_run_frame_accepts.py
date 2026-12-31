"""run.frame_accepts: AD-17 accepts by the scope of the row they answered (issue #2).

`run.accepted_paths` stays as it is and is read as Run-wide, which is what every accept
recorded before this revision meant; the server default is the backfill for the new column.

Revision ID: 0052_run_frame_accepts
Revises: 0051_run_standing_rules
Create Date: 2026-12-31
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0052_run_frame_accepts"
down_revision: str | None = "0051_run_standing_rules"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "run",
        sa.Column(
            "frame_accepts",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("run", "frame_accepts")
