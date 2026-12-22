/**
 * The unit suite's configuration is itself a gate: Playwright specs never run under vitest,
 * `astro:env/server` resolves to the real module with test secrets, and the poll interval is
 * the integer field G-6 and § 14 A-12 declare.
 */
import { readFileSync } from 'node:fs';

import { GARDEN_SECRET_KEY, GARDEN_SESSION_SECRET, GARDEN_TOKEN } from 'astro:env/server';
import { describe, expect, it } from 'vitest';

import astroConfig from '../../astro.config.mjs';
import vitestConfig from '../../vitest.config';

type Resolved = {
  test?: { include?: string[]; exclude?: string[]; env?: Record<string, string> };
};

async function resolved(): Promise<Resolved> {
  const exported: unknown = vitestConfig;
  const value =
    typeof exported === 'function' ? await exported({ command: 'serve', mode: 'test' }) : exported;
  return value as Resolved;
}

const SECRETS = ['GARDEN_TOKEN', 'GARDEN_SESSION_SECRET', 'GARDEN_SECRET_KEY'] as const;

describe('unit_only', () => {
  it('is built with getViteConfig, so astro:env modules resolve', () => {
    const text = readFileSync(new URL('../../vitest.config.ts', import.meta.url), 'utf8');

    expect(text).toMatch(/import\s*\{[^}]*getViteConfig[^}]*\}\s*from\s*'astro\/config'/);
    expect(text).toContain('getViteConfig(');
  });

  it('runs tests/unit only and never the Playwright specs', async () => {
    const { test } = await resolved();

    expect(test?.include).toEqual(['tests/unit/**/*.test.{ts,tsx}']);
    expect(test?.exclude).toContain('tests/e2e/**');
  });

  it('declares GARDEN_POLL_SECONDS as a positive integer defaulting to 30', () => {
    const field = astroConfig.env?.schema?.GARDEN_POLL_SECONDS as Record<string, unknown>;

    // Operator ruling 2026-12-22 (story 2.7 review park): `secret`, read when the server
    // starts, never inlined by the build; runtime-env.test.ts proves the runtime value is used
    expect(field).toMatchObject({
      type: 'number',
      context: 'server',
      access: 'secret',
      int: true,
      gt: 0,
      default: 30,
    });
  });
});

describe('provides_test_secrets', () => {
  it.each(SECRETS)('the config supplies a non-blank %s', async (name) => {
    const { test } = await resolved();

    expect(test?.env?.[name]?.trim()).toBeTruthy();
  });

  it('astro:env/server hands them to a test', () => {
    for (const value of [GARDEN_TOKEN, GARDEN_SESSION_SECRET, GARDEN_SECRET_KEY]) {
      expect(value.trim()).not.toBe('');
    }
  });

  it('the secret key placeholder decodes to 32 bytes', () => {
    expect(Buffer.from(GARDEN_SECRET_KEY, 'base64')).toHaveLength(32);
  });
});
