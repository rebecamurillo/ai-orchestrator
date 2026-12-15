# Test Automation Summary — orchestrator-ui-rebuild / epic-4-files

Generated: 2026-12-15. Dispatched with an empty story id, so this covers the whole epic.
Spec: `initiatives/orchestrator-ui-rebuild/epic-4-files/SPEC.md` (relative to the hub).
Stories: 1, 2, 3, 4 (through commit `486e0033`).
Previous summary (orchestrator-ui-rebuild / epic-3-initiative-workspace): in git history.

Frameworks: Playwright (`web-client/tests/e2e`, the `make e2e-ui` gate) against the built
server and the stub backend, with reads mocked by `page.route()`. The same pattern as `files.spec.ts`.

Stories 3 and 4 had already landed `files.spec.ts` for the e2e criteria they name: the file at
its own address in both scopes, copy link, Whole initiative ›, the Files tab, map › Files, and
the `/` key. The epic's other success criteria were tested only in unit tests (jsdom):
search (CAP-2), the reader's failure sentences and refused paths (CAP-3), untrusted Markdown
(CAP-3), and a run in no initiative (CAP-4). This run fills that gap in a real browser.
No existing test file was touched, and no shipped template is read. All fixtures are owned by the spec (hard rule 6).

## Generated Tests

### E2E tests — `web-client/tests/e2e/files-flows.spec.ts` (7 tests)

- [x] Search, a story id (CAP-2, AC-4.1): "1.2" in the run's Files tab keeps `1.2 canvas`,
  hides `1.20 palette` (match at a segment boundary), and the foot reads
  "{n} shown · names and titles". No "search inside files" link (ARCH-4).
- [x] Search, no match (CAP-2, AC-4.6): "zzz" shows "No file name or title contains “zzz”." and
  "clear" empties the field and brings the tree back.
- [x] Serving-run 403 (CAP-3, T-15): "{path} could not be read from run {id}: the orchestrator
  answered 403." with a link to the run.
- [x] A path no run wrote (CAP-3): "{path} is not a file of this initiative." with a link to the
  tree. No file read is made.
- [x] A refused path (UI-3): `*` in the address shows "This address does not name one file.". No read is made.
- [x] Untrusted Markdown (CAP-3, AC 3-6): `<script>`, a `javascript:` link and an image
  render as text. The reader holds no `<script>`, no `javascript:` anchor and no `<img>`. The
  script does not run and no dialog opens.
- [x] A run in no initiative (CAP-4, § 6.5, AC-4.5): the Files tab shows "Files of this run
  cannot be listed yet." with the search disabled and no tree. Neither `/files` nor
  `files-by-epic` is read.

### API tests

None generated. The one back-end change, `workflows[].files` of a Build workflow filled by
`initiative_detail_extras.auto_files` (the CAP-1 amendment), is covered by unit tests over the
shared fakes. No `e2e-api` scenario walks a Build run on a real stack and reads it. That would
need a new full hub walk (as in `test_initiative_advance.py`) in the docker `aio-e2e` stack.
It is left as a next step and not added here.

## Coverage (epic success criteria with a browser test)

- CAP-1 tree, scopes, working files folded: run scope covered (`files.spec.ts`, `files-flows`).
  The 129-file grouping and order is covered by unit tests only (`files-tree.test.tsx`).
- CAP-2 search: 2/2 browser paths covered (match, no match). `/` key in `files.spec.ts`.
- CAP-3 reader: address, reload, copy link, scope switch (`files.spec.ts`); 403, not-a-file,
  refused path and inert Markdown (`files-flows`). The freed-worktree sentence (404 on a run
  ended more than 7 days ago) is covered by unit tests only.
- CAP-4: the Files tab and map › Files (`files.spec.ts`), and the run in no initiative (`files-flows`).

## Verification

- `E2E_PREVIEW_PORT=4396 E2E_STUB_BACKEND_PORT=8796 make e2e-ui`: 530 passed, 1 skipped
  (`uj3.spec.ts`, which needs `E2E_BACKEND=real`). Both are bound off the default ports (hard rule 9).
- `prettier --check`, `eslint`, `tsc --noEmit` clean on the new spec.
- The e2e run rewrites the epic-5/6 screenshot PNGs as a side effect. They were restored, so the
  change is the new spec and this summary.

## Next Steps

- Add an `e2e-api` scenario that walks a Build run to its epics and reads `workflows[].files`
  (story files, epic files, `project-context.md`, `.auto/` with `epic` and `working`).
- Add a browser test for the freed-worktree sentence once a fixture run can carry an
  end time older than 7 days.
