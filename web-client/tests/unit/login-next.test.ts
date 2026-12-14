/**
 * Where a successful login goes (orchestrator-ui-rebuild story 2-7, AC6, AC8, AC12;
 * ARCHITECTURE.md UI-4 "Logged out"): `next` only when it names a path on this origin.
 */
import { describe, expect, it } from 'vitest';

import { loginAddress, safeNext } from '../../src/lib/login-next';

const ORIGIN = 'http://web-client.test';
const ID = '0193a000-0000-7000-8000-0000000000c4';

describe('safeNext', () => {
  it('refuses /\\evil, /%09/evil, //evil and https:', () => {
    expect(safeNext('/\\evil', ORIGIN)).toBe('/');
    expect(safeNext('/%09/evil', ORIGIN)).toBe('/');
    expect(safeNext('//evil', ORIGIN)).toBe('/');
    expect(safeNext('//evil.example', ORIGIN)).toBe('/');
    expect(safeNext('https://evil.example/x', ORIGIN)).toBe('/');
    expect(safeNext('https:', ORIGIN)).toBe('/');
  });

  it('refuses no next, an empty one, an undecodable one and other schemes', () => {
    expect(safeNext(null, ORIGIN)).toBe('/');
    expect(safeNext('', ORIGIN)).toBe('/');
    expect(safeNext('%E0%A4%A', ORIGIN)).toBe('/');
    expect(safeNext('/%5Cevil', ORIGIN)).toBe('/');
    expect(safeNext('javascript:alert(1)', ORIGIN)).toBe('/');
    expect(safeNext('http://other/x', ORIGIN)).toBe('/');
    expect(safeNext('/%2F/evil', ORIGIN)).toBe('/');
    expect(safeNext('/a\u0000b', ORIGIN)).toBe('/');
    expect(safeNext('/a\u007fb', ORIGIN)).toBe('/');
  });

  it('refuses a path whose dot segments resolve to //host', () => {
    expect(safeNext('/.//evil.example', ORIGIN)).toBe('/');
    expect(safeNext('/a/..//evil.example', ORIGIN)).toBe('/');
    expect(safeNext('/a/%2e%2e//evil.example', ORIGIN)).toBe('/');
    expect(safeNext('%2F.%2F%2Fevil.example', ORIGIN)).toBe('/');
    expect(safeNext('/a/../runs', ORIGIN)).toBe('/runs');
  });

  it('follows a same-origin path, its query and fragment kept', () => {
    expect(safeNext(`/workflows/${ID}?x=1#step-7`, ORIGIN)).toBe(`/workflows/${ID}?x=1#step-7`);
    expect(safeNext(`/runs/${ID}`, ORIGIN)).toBe(`/runs/${ID}`);
    expect(safeNext('/', ORIGIN)).toBe('/');
  });
});

describe('loginAddress', () => {
  it('encodes the path and query into next', () => {
    expect(loginAddress(`/workflows/${ID}`)).toBe(`/login?next=%2Fworkflows%2F${ID}`);
    expect(loginAddress('/runs?a=1&b=2')).toBe('/login?next=%2Fruns%3Fa%3D1%26b%3D2');
  });
});
