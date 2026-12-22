/**
 * The orchestrator instances the Garden Playwright suite reads (ARCHITECTURE.md G-8): one
 * server, one instance per path prefix `/i/{scenario}`, answering only `/healthz`,
 * `/api/v1/overview` and `/api/v1/ping` with fixture bodies.
 *
 * Scenarios:
 * - `connected`   — reads; serves the name `served-east`; ping 403 for the read token, 200 for
 *                   the writing token.
 * - `old`         — `/healthz` answers, the overview is 404 (an instance before the overview).
 * - `unconfirmed` — reads, but the ping answers 500, so the token cannot be confirmed read-only.
 * - `silent`      — `/healthz` answers 503.
 * - `flaky`       — as `connected` until `POST /control/flaky/down`, then `/healthz` 503 until
 *                   `POST /control/flaky/up`.
 *
 * `GET /control/log` lists every instance request as `{method, path, authorization}` so a spec
 * can prove Garden sends only GETs and sends a token only to the instance it belongs to;
 * `DELETE /control/log` clears it. Nothing here is a credential.
 */
import http from 'node:http';

const port = Number(process.env.GARDEN_E2E_STUB_PORT ?? 4392);
const READ_TOKEN = process.env.STUB_READ_TOKEN ?? '';
const WRITE_TOKEN = process.env.STUB_WRITE_TOKEN ?? '';

const down = new Set();
let log = [];

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

function overviewBody() {
  return {
    overview_contract: 1,
    instance: { name: 'served-east' },
    read_at: new Date().toISOString(),
    projects: [],
    initiatives: [],
    runs: [],
  };
}

function bearer(req) {
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
}

function instance(req, res, scenario, path) {
  log.push({
    method: req.method,
    path: `/i/${scenario}${path}`,
    authorization: req.headers.authorization ?? null,
  });
  const token = bearer(req);
  const known = token === READ_TOKEN || token === WRITE_TOKEN;
  const version = scenario === 'old' ? '0.9.0' : '1.0.0-beta.14';

  if (path === '/healthz') {
    if (scenario === 'silent' || (scenario === 'flaky' && down.has('flaky'))) {
      return send(res, 503, { status: 'unavailable' });
    }
    return send(res, 200, { status: 'ok', version });
  }
  if (path === '/api/v1/overview') {
    if (scenario === 'old') return send(res, 404, { title: 'not found' });
    if (!known) return send(res, 401, { title: 'unauthorized' });
    return send(res, 200, overviewBody());
  }
  if (path === '/api/v1/ping') {
    if (scenario === 'unconfirmed') return send(res, 500, { title: 'error' });
    if (token === WRITE_TOKEN) return send(res, 200, { status: 'ok' });
    if (token === READ_TOKEN) return send(res, 403, { title: 'forbidden' });
    return send(res, 401, { title: 'unauthorized' });
  }
  return send(res, 404, { title: 'not found' });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
  const path = url.pathname;

  if (path === '/control/log') {
    if (req.method === 'DELETE') {
      log = [];
      return send(res, 204);
    }
    return send(res, 200, log);
  }
  const control = /^\/control\/([a-z]+)\/(down|up)$/.exec(path);
  if (control && req.method === 'POST') {
    if (control[2] === 'down') down.add(control[1]);
    else down.delete(control[1]);
    return send(res, 204);
  }
  const match = /^\/i\/([a-z]+)(\/.*)$/.exec(path);
  if (match) return instance(req, res, match[1], match[2]);
  return send(res, 404, { title: 'not found' });
});

server.listen(port, '127.0.0.1');
