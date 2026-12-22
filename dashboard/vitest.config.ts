// the reference is what teaches Vite's `UserConfig` about `test`: `getViteConfig` takes a
// Vite config, and the `test` key is Vitest's augmentation of it
/// <reference types="vitest/config" />
import { getViteConfig } from 'astro/config';

// Placeholders, never credentials. They must be in `process.env` before `getViteConfig` runs:
// `env.validateSecrets` refuses a blank secret, and `astro:env/server` (the real module, not a
// stub) reads them from there. The key is 32 bytes of base64 because the registry decodes it.
const TEST_SECRETS = {
  GARDEN_TOKEN: 'unit-placeholder-garden-token',
  GARDEN_SESSION_SECRET: 'unit-placeholder-garden-session-secret',
  GARDEN_SECRET_KEY: Buffer.alloc(32, 1).toString('base64'),
};
for (const [name, value] of Object.entries(TEST_SECRETS)) process.env[name] ??= value;

// `*.test.tsx` run in jsdom through a `// @vitest-environment jsdom` docblock in each file:
// vitest 4 removed `environmentMatchGlobs`, and a docblock keeps one project and one report.
export default getViteConfig({
  test: {
    environment: 'node',
    env: TEST_SECRETS,
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    // Playwright specs are `make e2e-garden`'s and never run under vitest
    exclude: ['node_modules/**', 'dist/**', 'tests/e2e/**'],
    testTimeout: 30_000,
    // without it every CSS import, `?raw` included, is an empty string and `palette.ts` is empty
    css: { include: [/garden\.css/] },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.{ts,tsx}'],
      thresholds: {
        'src/lib/**': { lines: 90 },
        'src/stores/**': { lines: 90 },
      },
    },
  },
});
