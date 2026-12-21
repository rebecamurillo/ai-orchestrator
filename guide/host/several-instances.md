---
title: Several instances on one machine
kind: procedure
audience: host
---

Local agent on the host or the user only.

# Several instances on one machine

Several instances run side by side on one machine — a production instance and a demo, for
example — and Garden reads each of them. Each instance is a separate stack: its own folder, its
own compose project, its own ports, its own data. Set all of it before the instance's first
`./install.sh`; the steps below are in that order.

## 1. One folder per instance

Each instance lives in its own folder, extracted from the deploy package into a new, empty
directory — never the running instance's folder:

```bash
mkdir ~/aio-demo && cd ~/aio-demo
docker run --rm ghcr.io/rebecamurillo/ai-orchestrator/backend-api:<tag> kit bootstrap | tar x
cd ai-orchestrator
./install.sh env --tag <tag>     # only writes .env; starts nothing
```

Each folder keeps its own `.env`. Edit this one now, before the first `./install.sh`: every
`./install.sh` command acts on the stack of the folder it runs from, and that stack is named by
the `.env` of that folder.

## 2. A distinct COMPOSE_PROJECT_NAME

`COMPOSE_PROJECT_NAME` (default `aio`) names the stack's containers, network and volumes. Give
each instance its own value, for example `COMPOSE_PROJECT_NAME=aio-demo`.

Two folders that share a project name share one stack. When that project already has running
services, `./install.sh` skips its free-port check and runs `docker compose up -d`, which then
acts on the running instance's containers. A distinct project name, set before the first install
or start, keeps the new instance apart.

## 3. Distinct, free ports

`BACKEND_API_PORT` (default 8000) and `WEB_CLIENT_PORT` (default 4321) are where the instance
publishes its API and its web client. Each instance needs its own pair. Choose ports nothing
holds:

```bash
lsof -i :8100     # must print nothing
lsof -i :4421     # must print nothing
```

Never use a port a running instance holds. Set them in this folder's `.env`:

```bash
BACKEND_API_PORT=8100
WEB_CLIENT_PORT=4421
```

When a port is taken, `./install.sh` refuses and starts nothing; move this instance to another
free port. Nothing listening on that port is stopped.

## 4. ORCHESTRATOR_INSTANCE_NAME

`ORCHESTRATOR_INSTANCE_NAME` is optional: the display name Garden shows for this instance, for
example `ORCHESTRATOR_INSTANCE_NAME=demo`. Blank serves `null`.

## 5. ORCHESTRATOR_READ_TOKEN

`ORCHESTRATOR_READ_TOKEN` is the credential Garden reads the instance with. Set it to a long
random value, different from `ORCHESTRATOR_TOKEN`:

```bash
openssl rand -hex 32
```

It reads `GET /api/v1/overview` and nothing else: every other operation answers 403 to it, and
it is not a login. A read token equal to `ORCHESTRATOR_TOKEN` refuses start-up. Blank disables
it, and Garden cannot read the instance.

A value set before the first `./install.sh` takes effect with it. A change to an instance that
is already running takes effect only after that instance restarts, which you run
yourself, when you decide, for that instance alone.

## 6. A running instance is never touched

Installing or starting another instance — its own folder, its own `COMPOSE_PROJECT_NAME`, its
own ports — never stops or restarts a running one. Run each `./install.sh` command from the
folder of the instance it is meant for; `uninstall` and `docker compose down` belong only in
the folder of the instance they are meant to remove, never in another instance's folder.

With the `.env` written, install this instance from its folder:

```bash
./install.sh
```

## 7. Register each instance in Garden

On Garden's instances page, for each instance, enter:

- the name;
- the API address, `http://127.0.0.1:<BACKEND_API_PORT>`;
- the web address, `http://127.0.0.1:<WEB_CLIENT_PORT>`;
- the read token, that instance's `ORCHESTRATOR_READ_TOKEN`.

Then press **Add and read**. Garden reads the instance once before saving it; when that read
fails, it saves nothing. Repeat for each instance.
