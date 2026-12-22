import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { defineConfig } from '@playwright/test';

import {
  GARDEN_E2E_PORT,
  GARDEN_E2E_STUB_PORT,
  GARDEN_POLL_SECONDS,
  GARDEN_SECRET_KEY,
  GARDEN_SESSION_SECRET,
  GARDEN_TOKEN,
  GARDEN_URL,
  READ_TOKEN,
  STUB_URL,
  WRITE_TOKEN,
} from './tests/e2e/config';

/**
 * Garden's Playwright suite: the built server (`pnpm build` first) against the stub instances
 * server, both on their own ports. The registry lives in a fresh temporary folder per run, so
 * a run never reads or writes the operator's `data/instances.json`.
 */
process.env.GARDEN_E2E_DATA_DIR ??= mkdtempSync(join(tmpdir(), 'garden-e2e-'));

export default defineConfig({
  testDir: './tests/e2e',
  // one registry and one stub log are shared by every spec
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list']],
  use: {
    baseURL: GARDEN_URL,
    // software WebGL, so a runner with no GPU still draws the map and its labels
    launchOptions: { args: ['--use-angle=swiftshader'] },
  },
  webServer: [
    {
      command: 'node tests/e2e/stub-instances.mjs',
      url: `${STUB_URL}/a/healthz`,
      reuseExistingServer: false,
      env: {
        GARDEN_E2E_STUB_PORT: String(GARDEN_E2E_STUB_PORT),
        STUB_READ_TOKEN: READ_TOKEN,
        STUB_WRITE_TOKEN: WRITE_TOKEN,
      },
    },
    {
      // the standalone entry, as the image runs it; `PORT` and `HOST` are what it binds
      command: 'node ./dist/server/entry.mjs',
      url: `${GARDEN_URL}/api/health`,
      reuseExistingServer: false,
      env: {
        HOST: '127.0.0.1',
        PORT: String(GARDEN_E2E_PORT),
        GARDEN_TOKEN,
        GARDEN_SESSION_SECRET,
        GARDEN_SECRET_KEY,
        GARDEN_DATA_DIR: process.env.GARDEN_E2E_DATA_DIR,
        GARDEN_POLL_SECONDS: String(GARDEN_POLL_SECONDS),
      },
    },
  ],
});
