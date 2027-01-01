---
status: done
---

## Auto Run Result

Status: done

Cases added: none.

The repository has end-to-end suites (`backend-api/tests/e2e`, httpx against the compose stack, via
`make e2e-api`; playwright via `make e2e-ui`), but no acceptance criterion of
`_bmad-output/issues/115/REQUIREMENTS.md` is reachable through the UI or the API:

- AC-1 … AC-5 — the exit-3 refusal text of `deploy/install.sh upgrade` and the absence of an
  `upgrade-prepare` call: shell-script output on the host terminal, not an API or UI behaviour.
  REQUIREMENTS.md classes each as *unit (deploy-tests)*; the activity, hold and
  `upgrade-prepare` endpoints are unchanged (Out of scope).
- AC-6 … AC-8 — the registry-token prompt and `error:` line of `resolve_token`: shell-script
  output, *unit (deploy-tests)*.
- AC-9 — the text of `guide/host/upgrade.md` and the `<!-- guide:upgrade -->` block of
  `deploy/README.md`: a file check, *unit (deploy-tests, reading the files)*, plus `make lint`.
- `ui: no`: no web-client or Garden screen changes.

All nine are covered at the level REQUIREMENTS.md names, by
`deploy-tests/unit/test_upgrade_guidance.py` (already in the branch). The deployment stack lane
(`deploy-tests/stack`) is not run or extended by a dispatched agent (AD-31). No existing
end-to-end test was changed; no production code was changed.
