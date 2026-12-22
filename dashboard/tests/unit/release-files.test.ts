/**
 * Garden ships as an image and a compose file with the orchestrator's version (story 2.7;
 * owner decisions R3, R4, 2026-12-21; ARCHITECTURE.md G-7). No YAML parser is a dependency,
 * so the files are read as text.
 */
import { existsSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

function read(relative: string): string {
  const url = new URL(relative, import.meta.url);
  return existsSync(url) ? readFileSync(url, 'utf8') : '';
}

const VERSION = read('../../../VERSION').trim();

describe('dockerfile', () => {
  const text = read('../../Dockerfile');
  const stages = text.split(/^FROM\s/m);
  const runtime = stages.at(-1) ?? '';

  it('exists', () => {
    expect(text).not.toBe('');
  });

  it('is multi-stage on a Node 24 base', () => {
    expect(stages.length - 1).toBeGreaterThan(1);
    expect(text).toMatch(/node:24/);
  });

  it('installs from the lockfile and builds', () => {
    expect(text).toMatch(/pnpm install --frozen-lockfile/);
    expect(text).toMatch(/pnpm build/);
  });

  it('copies only dist, production node_modules and package.json into the runtime stage', () => {
    const copied = [...runtime.matchAll(/^COPY\s+(.*)$/gm)].map((m) => m[1] ?? '');

    expect(copied).toHaveLength(3);
    expect(copied.some((c) => /--from=runtime-deps\b.*\/node_modules\s/.test(c))).toBe(true);
    expect(copied.some((c) => /--from=build\b.*\/dist\s/.test(c))).toBe(true);
    expect(copied.some((c) => /--from=build\b.*\/package\.json\s/.test(c))).toBe(true);
  });

  it('runs as a non-root user, set before CMD', () => {
    const user = /^USER\s+(\S+)/m.exec(runtime);

    expect(user).not.toBeNull();
    expect(['root', '0']).not.toContain(user?.[1]);
    expect(runtime.indexOf('USER ')).toBeLessThan(runtime.search(/^CMD /m));
  });

  it('exposes the default Garden port and starts the standalone entry', () => {
    expect(runtime).toMatch(/^EXPOSE 4380$/m);
    expect(runtime).toMatch(/^CMD \["node", "dist\/server\/entry\.mjs"\]$/m);
  });

  it('checks its health on /api/health', () => {
    expect(runtime).toMatch(/^HEALTHCHECK\b[\s\S]*\/api\/health/m);
  });
});

describe('compose', () => {
  const text = read('../../compose.yml');

  it('exists', () => {
    expect(text).not.toBe('');
  });

  it('declares exactly one service, garden', () => {
    const block = /^services:\n((?:[ \t]+.*\n|\n)*)/m.exec(text)?.[1] ?? '';
    const keys = [...block.matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1]);

    expect(keys).toEqual(['garden']);
  });

  it('names the image at the current VERSION', () => {
    expect(VERSION).not.toBe('');
    expect(text).toMatch(
      new RegExp(
        `^\\s+image: ghcr\\.io/rebecamurillo/ai-orchestrator/dashboard:${VERSION.replace(/\./g, '\\.')}$`,
        'm',
      ),
    );
  });

  it('reads .env and uses host networking', () => {
    expect(text).toMatch(/^\s+env_file: \.env$/m);
    expect(text).toMatch(/^\s+network_mode: host$/m);
  });

  it('mounts a named volume at the data directory GARDEN_DATA_DIR names', () => {
    const dataDir = /^\s+GARDEN_DATA_DIR: (\S+)$/m.exec(text)?.[1];
    const mount = /^\s+- ([\w-]+):(\/\S+)$/m.exec(text);

    expect(dataDir).toBeDefined();
    expect(mount?.[2]).toBe(dataDir);
    expect(text).toMatch(new RegExp(`^volumes:\\n\\s+${mount?.[1] ?? '-'}:`, 'm'));
  });
});
