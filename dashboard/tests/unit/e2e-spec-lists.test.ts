import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, expect, it } from 'vitest';

const DASHBOARD = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// handed to the config so its own `mkdtempSync` fallback leaves nothing behind
const dataDir = mkdtempSync(join(tmpdir(), 'garden-e2e-list-'));

afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

it('playwright.config.ts collects the demo spec (`--list` starts no server)', () => {
  const result = spawnSync(
    join(DASHBOARD, 'node_modules', '.bin', 'playwright'),
    ['test', '--list', '--config', 'playwright.config.ts'],
    {
      cwd: DASHBOARD,
      encoding: 'utf8',
      env: { ...process.env, GARDEN_E2E_DATA_DIR: dataDir, CI: '' },
    },
  );

  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('demo.spec.ts');
}, 90_000);
