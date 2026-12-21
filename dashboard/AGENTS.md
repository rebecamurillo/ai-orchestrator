# AGENTS.md — dashboard (Garden)

Read the root `AGENTS.md` first; its hard rules bind this component. Garden is a separate,
read-only application that reads several orchestrator instances and draws them as a garden
city. The architecture is fixed by the initiative's `ARCHITECTURE.md`
(`initiatives/orchestrator-garden-dashboard/ARCHITECTURE.md` in the hub; G-1..G-10, promoted
to `_bmad-output/architecture/ARCHITECTURE-SPINE.md` at close-out). When code and those rules
disagree, stop and say so.

## Rules

1. **No instance token in the browser** (G-1). `src/instances/client.ts` is the only module
   that calls an instance, server side; islands, stores and components never import it
   (eslint). It calls exactly `GET /healthz`, `GET /api/v1/overview` and, at registration,
   `GET /api/v1/ping`, with `redirect: "manual"`.
2. **Read-only** (G-1, BR-2). No route or control of Garden changes an instance. Garden's own
   writes are its registry only.
3. **No storage beyond `{GARDEN_DATA_DIR}/instances.json`** (G-6). Tokens in it are
   AES-256-GCM with `GARDEN_SECRET_KEY`, never returned to the browser, never logged. No run
   data, history or cache on disk or in browser storage.
4. **The contract is generated** (AD-3, G-4): `src/api/schema.d.ts` comes only from
   `pnpm gen:api`; never edit it by hand.
5. **One poller** (G-5): `src/stores/instances.ts` polls each instance's read route every
   30 s and counts misses; the read route keeps no state.
6. **Stable places** (G-10): the layout is a pure function of the previous layout and the read;
   keys and order as G-10 states.
7. **State is word + mark** (root § Conventions, BR-12): on the map a state lives on the
   floating label, never in the colour of a figure, plant, roof or island.
8. **Tests never depend on WebGL** (G-8): the map's DOM layer is tested in jsdom with the
   `<Canvas>` replaced by a test double; no test asserts pixels. Every acceptance criterion's
   test runs under `make test`.
9. **Configuration is the environment** (AD-20 amended): settings through `astro:env` only,
   each listed in `.env.example`; `scripts/check-env.mjs` fails on a difference.

## Commands

```bash
make install        # root: installs dashboard/ with the other components
make lint           # includes dashboard: astro check, tsc, eslint, prettier, check-env, test pairs
make test           # includes dashboard: vitest with coverage (90 % lines on src/lib, src/stores)
make openapi        # regenerates contracts/openapi.json and both schema.d.ts
make e2e-garden     # Playwright against astro preview and a stub instance server (own ports)
```
