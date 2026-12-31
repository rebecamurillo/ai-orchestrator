#!/bin/sh
# Issue #123: runs the files-search pending-search case on a clock that makes React's Scheduler
# yield after every unit of work (the CI-load ordering). Fails while the case reads the focus once.
cd "$(dirname "$0")/../../../web-client" || exit 2
exec pnpm exec vitest run tests/unit/files-search-pending-focus-awaited.test.tsx \
  -t 'a pending search is taken on mount: the field is focused and the flag cleared'
