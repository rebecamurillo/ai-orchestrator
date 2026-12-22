/**
 * The orchestrator instances the Garden Playwright suite reads (ARCHITECTURE.md G-8): one
 * server, answering only `/healthz`, `/api/v1/overview` and `/api/v1/ping` with fixture bodies,
 * for two families of instances.
 *
 * Scenario instances, one per path prefix `/i/{scenario}`:
 * - `connected`   — reads; serves the name `served-east`; ping 403 for the read token, 200 for
 *                   the writing token.
 * - `old`         — `/healthz` answers, the overview is 404 (an instance before the overview).
 * - `unconfirmed` — reads, but the ping answers 500, so the token cannot be confirmed read-only.
 * - `silent`      — `/healthz` answers 503.
 * - `flaky`       — as `connected` until `POST /control/flaky/down`, then `/healthz` 503 until
 *                   `POST /control/flaky/up`.
 *
 * Demo instances, the EXPERIENCE.md § 10 walk, one per path prefix `/a`, `/b`, `/c`:
 * - `a` (`studio`)       — one initiative with a running gardener that has a cost, and a run
 *                          outside any initiative whose cost is not recorded (`cost_usd: null`).
 * - `b` (`client-north`) — one initiative with a run waiting on the operator, its park reason
 *                          and step address set. `POST /control/b/down` makes every `/b` request
 *                          end with a closed socket and no HTTP answer; `POST /control/b/up`
 *                          restores it.
 * - `c`                  — version 0.9.0: `/healthz` answers, the overview is 404 (too old).
 * Their overviews carry no initiative `status` (contract 1 as amended, ARCHITECTURE.md § 14 A-1).
 *
 * `GET /control/log` lists every instance request as `{method, path, authorization}` so a spec
 * can prove Garden sends only GETs and sends a token only to the instance it belongs to;
 * `DELETE /control/log` clears it. Nothing here is a credential.
 */
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const MINUTE = 60_000;

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

function bearer(req) {
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
}

const ago = (minutes) => new Date(Date.now() - minutes * MINUTE).toISOString();

function scenarioOverview() {
  return {
    overview_contract: 1,
    instance: { name: 'served-east' },
    read_at: new Date().toISOString(),
    projects: [],
    initiatives: [],
    runs: [],
  };
}

const DEMO = {
  a: {
    version: '1.0.0-beta.14',
    overview: () => {
      const project = '019b4a10-0000-7000-8000-00000000a001';
      const initiative = '019b4a10-0000-7000-8000-00000000a101';
      return {
        overview_contract: 1,
        instance: { name: 'studio' },
        read_at: new Date().toISOString(),
        projects: [{ id: project, name: 'ai-orchestrator' }],
        initiatives: [
          {
            id: initiative,
            project_id: project,
            name: 'orchestrator-garden-dashboard',
            slug: 'orchestrator-garden-dashboard',
            created_at: '2026-12-01T09:00:00Z',
            epics: [{ frame: 'garden-2', stories_done: 2, stories_total: 5, title: 'The read' }],
          },
        ],
        runs: [
          {
            id: '019b4a10-0000-7000-8000-00000000a201',
            project_id: project,
            initiative_id: initiative,
            label: 'orchestrator-garden-dashboard',
            status: 'running',
            cost_usd: '6.40',
            park: null,
            steps: [
              {
                kind: 'agent',
                label: 'dev',
                model: 'claude-opus-5-5',
                path: 'dev',
                started_at: ago(12),
                story_id: '2.3',
                story_title: 'Hover card on a character',
              },
            ],
          },
          {
            id: '019b4a10-0000-7000-8000-00000000a202',
            project_id: project,
            initiative_id: null,
            label: 'fix: e2e port leak',
            status: 'running',
            cost_usd: null,
            park: null,
            steps: [
              {
                kind: 'agent',
                label: 'fix',
                model: null,
                path: 'fix',
                started_at: null,
                story_id: null,
                story_title: null,
              },
            ],
          },
        ],
      };
    },
  },
  b: {
    version: '1.0.0-beta.14',
    overview: () => {
      const project = '019b4a10-0000-7000-8000-00000000b001';
      const initiative = '019b4a10-0000-7000-8000-00000000b101';
      return {
        overview_contract: 1,
        instance: { name: 'client-north' },
        read_at: new Date().toISOString(),
        projects: [{ id: project, name: 'my-family-app' }],
        initiatives: [
          {
            id: initiative,
            project_id: project,
            name: 'family-calendar',
            slug: 'family-calendar',
            created_at: '2026-12-10T09:00:00Z',
            epics: [{ frame: 'calendar-1', stories_done: 1, stories_total: 4, title: 'Calendar' }],
          },
        ],
        runs: [
          {
            id: '019b4a10-0000-7000-8000-00000000b201',
            project_id: project,
            initiative_id: initiative,
            label: 'family-calendar',
            status: 'needs_you',
            cost_usd: '2.15',
            park: {
              reason: 'checkpoint: approve the plan',
              since: ago(20),
              step_path: 'plan[0]/review',
              step_label: 'Review the plan',
            },
            steps: [],
          },
        ],
      };
    },
  },
  c: { version: '0.9.0', overview: null },
};

/**
 * The stub server, not yet listening. `readToken` is answered 403 by every ping and
 * `writeToken` 200, as an instance's read-only and full tokens are.
 */
export function createStubInstances({ readToken, writeToken }) {
  const down = new Set();
  let log = [];

  function record(req, path) {
    log.push({ method: req.method, path, authorization: req.headers.authorization ?? null });
  }

  function ping(res, token) {
    if (token === writeToken) return send(res, 200, { status: 'ok' });
    if (token === readToken) return send(res, 403, { title: 'forbidden' });
    return send(res, 401, { title: 'unauthorized' });
  }

  function scenarioInstance(req, res, scenario, path) {
    record(req, `/i/${scenario}${path}`);
    const token = bearer(req);
    const known = token === readToken || token === writeToken;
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
      return send(res, 200, scenarioOverview());
    }
    if (path === '/api/v1/ping') {
      if (scenario === 'unconfirmed') return send(res, 500, { title: 'error' });
      return ping(res, token);
    }
    return send(res, 404, { title: 'not found' });
  }

  function demoInstance(req, res, name, path) {
    record(req, `/${name}${path}`);
    // no HTTP answer at all: Garden reads a dropped connection as `no_answer`
    if (down.has(name)) return req.socket.destroy();
    const demo = DEMO[name];
    const token = bearer(req);
    const known = token === readToken || token === writeToken;

    if (path === '/healthz') return send(res, 200, { status: 'ok', version: demo.version });
    if (path === '/api/v1/overview') {
      if (!known) return send(res, 401, { title: 'unauthorized' });
      if (demo.overview === null) return send(res, 404, { title: 'not found' });
      return send(res, 200, demo.overview());
    }
    if (path === '/api/v1/ping') return ping(res, token);
    return send(res, 404, { title: 'not found' });
  }

  return http.createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;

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
    const demo = /^\/(a|b|c)(\/.*)$/.exec(path);
    if (demo) return demoInstance(req, res, demo[1], demo[2]);
    const scenario = /^\/i\/([a-z]+)(\/.*)$/.exec(path);
    if (scenario) return scenarioInstance(req, res, scenario[1], scenario[2]);
    return send(res, 404, { title: 'not found' });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createStubInstances({
    readToken: process.env.STUB_READ_TOKEN ?? '',
    writeToken: process.env.STUB_WRITE_TOKEN ?? '',
  }).listen(Number(process.env.GARDEN_E2E_STUB_PORT ?? 4392), '127.0.0.1');
}
