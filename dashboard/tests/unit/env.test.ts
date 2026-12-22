/**
 * Start-up refuses a blank secret (story 2.2 AC7, G-6): the `astro:env` schema marks the three
 * secrets required with `min: 1`, and `env.validateSecrets` validates them at start. Astro maps
 * a blank variable to `undefined` before validating, so both are checked.
 */
import { validateEnvVariable } from 'astro/env/runtime';
import { describe, expect, it } from 'vitest';

import astroConfig from '../../astro.config.mjs';

const SECRETS = ['GARDEN_TOKEN', 'GARDEN_SESSION_SECRET', 'GARDEN_SECRET_KEY'] as const;

type Field = Parameters<typeof validateEnvVariable>[1] & { optional?: boolean; min?: number };

const env = astroConfig.env as {
  validateSecrets?: boolean;
  schema: Record<string, Field>;
};

describe('refuses_blank_secrets', () => {
  it('validates secrets at start', () => {
    expect(env.validateSecrets).toBe(true);
  });

  it.each(SECRETS)('%s is required with min 1', (name) => {
    const field = env.schema[name]!;
    expect(field.optional).toBeFalsy();
    expect(field.min).toBe(1);
  });

  it.each(SECRETS)('%s refuses a missing or blank value and accepts a set one', (name) => {
    const field = env.schema[name]!;
    expect(validateEnvVariable(undefined, field).ok).toBe(false);
    expect(validateEnvVariable('', field).ok).toBe(false);
    expect(validateEnvVariable('set', field).ok).toBe(true);
  });
});
