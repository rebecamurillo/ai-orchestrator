# Deploying Garden

Garden is the read-only view of several orchestrator instances (`dashboard/README.md`). This
folder deploys it from the image `release.yml` published, with no checkout and no build. It is
independent of the orchestrator stack in `../docker-compose.yml`: its own compose file, its own
`.env`, its own volume.

## Prerequisites

- Docker with the compose plugin.
- `docker login ghcr.io -u <your-github-user>`, the password a GitHub personal access token
  (classic) with `read:packages`, as in `../README.md`.

## Start it

```bash
cp .env.example .env     # then fill in the three secrets
docker compose pull
docker compose up -d --wait
curl -fsS http://127.0.0.1:4380/api/health
```

Each secret is `openssl rand -base64 32` (`GARDEN_SECRET_KEY` must be exactly that: 32 bytes,
base64). Compose refuses to start while one of the three is blank. Open
`http://127.0.0.1:4380` and log in with `GARDEN_TOKEN`; the port is `GARDEN_PORT` in `.env`.

## Show an instance in Garden

On each instance to show:

1. It must run the same release as Garden (`GET /healthz` names the version).
2. In that instance's `.env`, set `ORCHESTRATOR_READ_TOKEN` (`openssl rand -base64 32`; it opens
   the overview read-only and nothing else) and, optionally, `ORCHESTRATOR_INSTANCE_NAME`, the
   name Garden shows. Then restart its backend-api so the values are read.
3. In Garden, on the Instances page, register it with:
   - URL `http://host.docker.internal:<BACKEND_API_PORT>` when it runs on the same host as
     Garden (8010 on the first production host), or its public URL when it runs elsewhere;
   - the read token from step 2.

On Docker Desktop, `host.docker.internal` is the host's loopback, where an instance publishes
its port. On Linux it is the docker bridge, so an instance bound to `127.0.0.1` is not
reachable that way: use an address the bridge reaches, or join Garden to the instance's
network with the override shown in `docker-compose.yml` and register `http://backend-api:<port>`.

## Behind a TLS proxy

Keep `BIND_ADDRESS=127.0.0.1` and let a proxy on the host terminate TLS. Set
`GARDEN_PUBLIC_ORIGIN` in `.env` to the public origin (for example `https://garden.example`),
or every write is refused as a foreign origin. The proxy keeps the `Host` header and sends
`X-Forwarded-Proto: https`.

## Upgrade

Change the tag of `image:` in `docker-compose.yml` to the release you are moving to, then:

```bash
docker compose pull
docker compose up -d
```

The registry lives in the `garden-data` volume and survives. It holds each instance's read token
encrypted with `GARDEN_SECRET_KEY`; losing that key makes every stored token unreadable, and
every instance has to be registered again. Back up `.env` with the same care as the key.
