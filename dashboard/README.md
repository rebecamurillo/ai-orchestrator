# Garden

Garden is a read-only view of several orchestrator instances, drawn as a garden city: each
instance an island, each project a district, each initiative a plot, each running step a
gardener at work. It is its own application with its own login. It reads each registered
instance server side, through `/healthz` and `/api/v1/overview` with that instance's read
token (`ORCHESTRATOR_READ_TOKEN`), and never changes anything on an instance. The browser
only ever talks to Garden.

## Settings

Every setting is an environment variable, declared in `astro.config.mjs` and listed with a
comment in `.env.example` (`node scripts/check-env.mjs` fails when the two differ).

| Variable                | Required | Default  | What it is                                                                                                                    |
| ----------------------- | -------- | -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `GARDEN_TOKEN`          | yes      | —        | The one login to Garden.                                                                                                      |
| `GARDEN_SESSION_SECRET` | yes      | —        | Signs the session cookie; changing it ends every session.                                                                     |
| `GARDEN_SECRET_KEY`     | yes      | —        | 32 bytes, base64 (`openssl rand -base64 32`); encrypts the instance tokens in the registry.                                   |
| `GARDEN_DATA_DIR`       | no       | `./data` | The folder holding the registry, `instances.json`.                                                                            |
| `GARDEN_PORT`           | no       | `4380`   | The port Garden listens on, read by `astro dev` and by `pnpm build`; the built server keeps it.                               |
| `GARDEN_POLL_SECONDS`   | no       | `30`     | Seconds between two reads of each instance; a positive integer.                                                               |
| `GARDEN_PUBLIC_ORIGIN`  | no       | —        | Garden's public origin behind a proxy (for example `https://garden.example`), checked on writes; read when the server starts. |

A blank `GARDEN_TOKEN`, `GARDEN_SESSION_SECRET` or `GARDEN_SECRET_KEY` refuses start-up.

Behind a TLS proxy, set `GARDEN_PUBLIC_ORIGIN` to Garden's public origin (for example `https://garden.example`), or every write is refused as a foreign origin.
The proxy keeps the `Host` header and sends `X-Forwarded-Proto: https`; Garden trusts the forwarded scheme and never a forwarded host.

## Deploy

A production host runs Garden from the released image with `deploy/garden/docker-compose.yml`
and its `.env.example`; `deploy/garden/README.md` is the procedure, including how to show an
instance in it.

## Running it as a Node process

For development, or where a container cannot reach an instance, Garden runs as a Node process
from the checkout:

```bash
pnpm --dir dashboard install --frozen-lockfile
pnpm --dir dashboard build && node dashboard/dist/server/entry.mjs
```

with the settings above in the environment. The built server listens on the `GARDEN_PORT`
that was set when `pnpm build` ran; `PORT` (and `HOST`) set when it starts override it.

## The registry

Garden stores one file and nothing else: `{GARDEN_DATA_DIR}/instances.json`, the registered
instances with their read tokens encrypted with `GARDEN_SECRET_KEY`.

- **Backing up** is copying `{GARDEN_DATA_DIR}/instances.json`.
- **Losing `GARDEN_SECRET_KEY`** makes every stored token unreadable: every instance has to be
  registered again.
- **An unreadable `instances.json`** (it does not parse, is not a list, or holds an entry
  without its five fields) stops every registry route with "registry unreadable". Garden never
  overwrites it: fix the file or remove it by hand.
