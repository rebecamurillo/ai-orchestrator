/**
 * The Garden session (G-6, story 2.2 AC4): a signed cookie carrying its issue time and the
 * sha256 of `GARDEN_TOKEN`, so a changed token or a 30-day-old cookie ends the session.
 */
import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  clearedCookieHeader,
  sessionCookieHeader,
  sign,
  tokenHash,
  tokenMatches,
  verify,
} from '../../src/lib/session';

const SECRET = 'unit-session-secret';
const TOKEN = 'unit-token';
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

const fresh = () => sign({ iat: NOW, token_sha256: tokenHash(TOKEN) }, SECRET);
const expected = { token: TOKEN, now: NOW };

function b64(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

/** A cookie with a valid signature over an arbitrary body, to reach the checks past it. */
function signedBody(body: string): string {
  const encoded = b64(body);
  return `${encoded}.${createHmac('sha256', SECRET).update(encoded).digest('hex')}`;
}

describe('constants', () => {
  it('names the cookie and its 30-day life', () => {
    expect(SESSION_COOKIE).toBe('garden_session');
    expect(SESSION_MAX_AGE_SECONDS).toBe(2_592_000);
  });
});

describe('tokenHash', () => {
  it('is the sha256 hex of the token', () => {
    expect(tokenHash('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('verify', () => {
  it('accepts a fresh cookie for the current token', () => {
    expect(verify(fresh(), SECRET, expected)).toBe(true);
  });

  it('accepts a cookie exactly 30 days old', () => {
    expect(verify(fresh(), SECRET, { token: TOKEN, now: NOW + 30 * DAY })).toBe(true);
  });

  it('refuses a cookie signed for a different GARDEN_TOKEN', () => {
    expect(verify(fresh(), SECRET, { token: 'another-token', now: NOW })).toBe(false);
  });

  it('refuses a cookie older than 30 days', () => {
    expect(verify(fresh(), SECRET, { token: TOKEN, now: NOW + 30 * DAY + 1 })).toBe(false);
  });

  it('refuses a cookie issued in the future', () => {
    expect(verify(fresh(), SECRET, { token: TOKEN, now: NOW - 1 })).toBe(false);
  });

  it('refuses a cookie signed with another secret', () => {
    expect(verify(fresh(), 'another-secret', expected)).toBe(false);
  });

  it('refuses every cookie when the secret is empty', () => {
    const forged = sign({ iat: NOW, token_sha256: tokenHash(TOKEN) }, '');
    expect(verify(forged, '', expected)).toBe(false);
  });

  it('refuses a tampered payload', () => {
    const [, signature] = fresh().split('.');
    const body = b64(JSON.stringify({ iat: NOW + 1, token_sha256: tokenHash(TOKEN) }));
    expect(verify(`${body}.${signature}`, SECRET, expected)).toBe(false);
  });

  it('refuses a tampered signature', () => {
    const cookie = fresh();
    const flipped = cookie.slice(0, -1) + (cookie.endsWith('0') ? '1' : '0');
    expect(verify(flipped, SECRET, expected)).toBe(false);
  });

  it.each([
    ['absent', undefined],
    ['empty', ''],
    ['no dot', 'abc'],
    ['short signature', 'abc.def'],
    ['upper-case signature', `abc.${'A'.repeat(64)}`],
    ['two dots', `a.b.${'0'.repeat(64)}`],
    ['bad base64 characters', `a+b.${'0'.repeat(64)}`],
  ])('refuses a malformed cookie (%s)', (_name, cookie) => {
    expect(verify(cookie, SECRET, expected)).toBe(false);
  });

  it.each([
    ['not JSON', 'not json'],
    ['JSON null', 'null'],
    ['a JSON array', '[]'],
    ['no iat', JSON.stringify({ token_sha256: tokenHash(TOKEN) })],
    ['a string iat', JSON.stringify({ iat: String(NOW), token_sha256: tokenHash(TOKEN) })],
    ['a fractional iat', JSON.stringify({ iat: NOW + 0.5, token_sha256: tokenHash(TOKEN) })],
    ['a huge iat', JSON.stringify({ iat: 1e300, token_sha256: tokenHash(TOKEN) })],
    ['no token hash', JSON.stringify({ iat: NOW })],
    ['a numeric token hash', JSON.stringify({ iat: NOW, token_sha256: 5 })],
  ])('refuses a correctly signed body that is %s, without throwing', (_name, body) => {
    expect(() => verify(signedBody(body), SECRET, expected)).not.toThrow();
    expect(verify(signedBody(body), SECRET, expected)).toBe(false);
  });

  it('accepts a correctly signed well-formed body (the helper is sound)', () => {
    const body = JSON.stringify({ iat: NOW, token_sha256: tokenHash(TOKEN) });
    expect(verify(signedBody(body), SECRET, expected)).toBe(true);
  });
});

describe('tokenMatches', () => {
  it('matches the expected token', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
  });

  it('refuses another token, including a prefix', () => {
    expect(tokenMatches('unit', TOKEN)).toBe(false);
    expect(tokenMatches('wrong', TOKEN)).toBe(false);
  });

  it('matches nothing when the expected value is empty', () => {
    expect(tokenMatches('', '')).toBe(false);
    expect(tokenMatches('anything', '')).toBe(false);
  });
});

describe('cookie headers', () => {
  it('writes the session cookie without Secure over http', () => {
    expect(sessionCookieHeader('v', false)).toBe(
      'garden_session=v; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000',
    );
  });

  it('adds Secure over https', () => {
    expect(sessionCookieHeader('v', true)).toBe(
      'garden_session=v; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000; Secure',
    );
  });

  it('clears the cookie with Max-Age=0', () => {
    expect(clearedCookieHeader(false)).toBe(
      'garden_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0',
    );
    expect(clearedCookieHeader(true)).toBe(
      'garden_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure',
    );
  });
});
