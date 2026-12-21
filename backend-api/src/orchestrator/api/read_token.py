"""The operations `ORCHESTRATOR_READ_TOKEN` may call (AD-4, AD-5; owner decision R1,
2026-12-21). Every other protected operation answers that bearer a 403.

Named by FastAPI `unique_id` (`operationId` in `contracts/openapi.json`), so a renamed handler
or path drops out of the list rather than widening it.
"""

from __future__ import annotations

READ_TOKEN_OPERATIONS: frozenset[str] = frozenset({"read_overview_api_v1_overview_get"})
