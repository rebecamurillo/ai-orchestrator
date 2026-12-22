/**
 * `GET /api/health` (story 2.2, G-1): the container healthcheck, answered without a session
 * and without reading any instance or the registry.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import pkg from '../../package.json';
import { GET, prerender } from '../../src/pages/api/health';

describe('GET /api/health', () => {
  it('answers ok and the package version', async () => {
    const response = await GET({} as never);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({ status: 'ok', version: pkg.version });
  });

  it('is rendered on demand', () => {
    expect(prerender).toBe(false);
  });

  it('reads no instance, no registry and no setting', () => {
    const text = readFileSync(new URL('../../src/pages/api/health.ts', import.meta.url), 'utf8');

    expect(text).not.toMatch(/instances/);
    expect(text).not.toMatch(/registry/);
    expect(text).not.toMatch(/astro:env/);
  });
});
