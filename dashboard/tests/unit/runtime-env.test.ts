/**
 * GARDEN_PUBLIC_ORIGIN and GARDEN_POLL_SECONDS are read from the process environment when the
 * built server runs, never fixed by the build (Operator ruling 2026-12-22, story 2.7 review
 * park: both are `access: 'secret'`, so a released image honours the container's values).
 *
 * The server is built once with one pair of values and run with another; only the runtime pair
 * may be observed. The built handler runs in a child process (no socket is bound) so the
 * build's modules and the test's environment never mix.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import astroConfig from '../../astro.config.mjs';
import { sign, tokenHash } from '../../src/lib/session';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ROOT, 'node_modules', '.bin', 'astro');

const SECRETS = {
  GARDEN_TOKEN: 'runtime-env-placeholder-token',
  GARDEN_SESSION_SECRET: 'runtime-env-placeholder-session-secret',
  GARDEN_SECRET_KEY: Buffer.alloc(32, 3).toString('base64'),
};
const AT_BUILD = { GARDEN_PUBLIC_ORIGIN: 'https://build.example', GARDEN_POLL_SECONDS: '11' };
const AT_RUN = { GARDEN_PUBLIC_ORIGIN: 'https://garden.example', GARDEN_POLL_SECONDS: '7' };

// Drives the built handler with an in-memory request and response and prints what it answered.
const DRIVER = `
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';

const { handler } = await import(process.env.ENTRY);
const requests = JSON.parse(process.env.REQUESTS);

function call({ method, path, headers }) {
  return new Promise((resolve) => {
    const req = Readable.from([]);
    Object.assign(req, {
      method,
      url: path,
      headers: { host: '127.0.0.1:4380', ...headers },
      socket: Object.assign(new EventEmitter(), { remoteAddress: '127.0.0.1', destroyed: false }),
    });
    const res = new EventEmitter();
    const chunks = [];
    const outHeaders = {};
    Object.assign(res, {
      req,
      statusCode: 200,
      setHeader: (k, v) => { outHeaders[k.toLowerCase()] = v; },
      getHeader: (k) => outHeaders[k.toLowerCase()],
      removeHeader: (k) => { delete outHeaders[k.toLowerCase()]; },
      writeHead(status, h) { this.statusCode = status; Object.assign(outHeaders, h ?? {}); return this; },
      write: (c) => { chunks.push(Buffer.from(c)); return true; },
      end(c) {
        if (c) chunks.push(Buffer.from(c));
        resolve({ status: this.statusCode, body: Buffer.concat(chunks).toString('utf8') });
        this.emit('finish');
      },
    });
    handler(req, res);
  });
}

const out = [];
for (const r of requests) out.push(await call(r));
process.stdout.write(JSON.stringify(out));
`;

type Answer = { status: number; body: string };

let outDir = '';
let dataDir = '';

function runBuilt(requests: { method: string; path: string; headers: Record<string, string> }[]) {
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', DRIVER], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      ASTRO_NODE_AUTOSTART: 'disabled',
      ENTRY: pathToFileURL(join(outDir, 'server', 'entry.mjs')).href,
      REQUESTS: JSON.stringify(requests),
      GARDEN_DATA_DIR: dataDir,
      ...SECRETS,
      ...AT_RUN,
    },
  });
  return JSON.parse(stdout) as Answer[];
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

beforeAll(() => {
  // inside the package, so the built server resolves its dependencies from node_modules
  const cache = join(ROOT, 'node_modules', '.cache');
  mkdirSync(cache, { recursive: true });
  outDir = mkdtempSync(join(cache, 'garden-runtime-env-'));
  dataDir = mkdtempSync(join(tmpdir(), 'garden-runtime-data-'));
  execFileSync(ASTRO, ['build', '--outDir', outDir], {
    cwd: ROOT,
    stdio: 'pipe',
    env: { PATH: process.env.PATH, ...SECRETS, ...AT_BUILD },
  });
}, 120_000);

afterAll(() => {
  for (const dir of [outDir, dataDir]) if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('schema', () => {
  it.each(['GARDEN_PUBLIC_ORIGIN', 'GARDEN_POLL_SECONDS'])(
    '%s is a server secret, so the build never inlines it',
    (name) => {
      const field = astroConfig.env?.schema?.[name] as Record<string, unknown>;

      expect(field).toMatchObject({ context: 'server', access: 'secret' });
    },
  );
});

describe('the build fixes neither value', () => {
  it('no build-time value appears in the built server or client', () => {
    const text = filesUnder(outDir)
      .filter((path) => /\.(m?js|html)$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');

    expect(text).not.toContain(AT_BUILD.GARDEN_PUBLIC_ORIGIN);
    expect(text).not.toMatch(/"pollSeconds":\s*11\b/);
  });
});

describe('the built server reads them at runtime', () => {
  it('GARDEN_PUBLIC_ORIGIN: a write from the runtime origin passes the Origin check, the build-time one does not', () => {
    const write = (origin: string) => ({
      method: 'POST',
      path: '/api/instances',
      headers: { origin, 'content-type': 'application/json' },
    });
    const [fromRuntime, fromBuild, fromSelf] = runBuilt([
      write(AT_RUN.GARDEN_PUBLIC_ORIGIN),
      write(AT_BUILD.GARDEN_PUBLIC_ORIGIN),
      write('http://127.0.0.1:4380'),
    ]);

    // past the Origin check, the missing session is what refuses it
    expect(fromRuntime?.status).toBe(401);
    expect(fromBuild?.status).toBe(403);
    // with a public origin set, the request's own origin is no longer the expected one
    expect(fromSelf?.status).toBe(403);
  });

  it('GARDEN_POLL_SECONDS: the instances page hands the runtime value to the island', () => {
    const now = Date.now();
    const cookie = sign(
      { iat: now, token_sha256: tokenHash(SECRETS.GARDEN_TOKEN) },
      SECRETS.GARDEN_SESSION_SECRET,
    );
    const [page] = runBuilt([
      { method: 'GET', path: '/instances', headers: { cookie: `garden_session=${cookie}` } },
    ]);

    expect(page?.status).toBe(200);
    const props = /<astro-island[^>]*\sprops="([^"]*)"/.exec(page?.body ?? '')?.[1] ?? '';
    const decoded = props.replaceAll('&quot;', '"');
    expect(decoded).toContain('"pollSeconds":[0,7]');
    expect(decoded).not.toContain('"pollSeconds":[0,11]');
  });
});
