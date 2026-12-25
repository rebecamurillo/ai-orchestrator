/**
 * The Origin check on writes (ARCHITECTURE.md § 14 A-9, story 2.2): the expected origin is
 * `GARDEN_PUBLIC_ORIGIN` normalized, or the request's own.
 */
import { describe, expect, it } from 'vitest';

import { isAllowedOrigin, needsOriginCheck, parsePublicOrigin } from '../../src/lib/origin';

const REFUSED = 'GARDEN_PUBLIC_ORIGIN must be an absolute http or https URL';

describe('parsePublicOrigin', () => {
  it('is undefined when unset or blank', () => {
    expect(parsePublicOrigin(undefined)).toBeUndefined();
    expect(parsePublicOrigin('')).toBeUndefined();
  });

  it.each([
    ['https://garden.example', 'https://garden.example'],
    ['https://garden.example/', 'https://garden.example'],
    ['https://garden.example/some/path?q=1', 'https://garden.example'],
    ['http://127.0.0.1:4380', 'http://127.0.0.1:4380'],
    ['HTTPS://Garden.Example:443/', 'https://garden.example'],
  ])('normalizes %s to %s', (value, origin) => {
    expect(parsePublicOrigin(value)).toBe(origin);
  });

  it.each(['garden.example', 'ftp://garden.example', 'javascript:alert(1)', '/relative', ' '])(
    'refuses %s',
    (value) => {
      expect(() => parsePublicOrigin(value)).toThrow(REFUSED);
    },
  );
});

describe('isAllowedOrigin', () => {
  const request = (origin?: string) =>
    new Request('http://127.0.0.1:4380/api/instances', {
      method: 'POST',
      headers: origin === undefined ? {} : { Origin: origin },
    });

  it('refuses an absent Origin', () => {
    expect(isAllowedOrigin(request(), undefined)).toBe(false);
    expect(isAllowedOrigin(request(), 'https://garden.example')).toBe(false);
  });

  it('refuses the literal "null" Origin', () => {
    expect(isAllowedOrigin(request('null'), undefined)).toBe(false);
  });

  it('accepts the request’s own origin when no public origin is set', () => {
    expect(isAllowedOrigin(request('http://127.0.0.1:4380'), undefined)).toBe(true);
  });

  it.each(['http://127.0.0.1:4381', 'https://127.0.0.1:4380', 'http://evil.example'])(
    'refuses %s when no public origin is set',
    (origin) => {
      expect(isAllowedOrigin(request(origin), undefined)).toBe(false);
    },
  );

  it('accepts only the public origin when one is set', () => {
    expect(isAllowedOrigin(request('https://garden.example'), 'https://garden.example')).toBe(true);
    expect(isAllowedOrigin(request('http://127.0.0.1:4380'), 'https://garden.example')).toBe(false);
  });
});

describe('needsOriginCheck', () => {
  it.each(['GET', 'HEAD'])('skips %s', (method) => {
    expect(needsOriginCheck(method)).toBe(false);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('checks %s', (method) => {
    expect(needsOriginCheck(method)).toBe(true);
  });
});
