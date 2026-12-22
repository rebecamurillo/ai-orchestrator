/**
 * Epic 2 retro F1 (Operator ruling 2026-12-22), the same defect as web-client issue #81:
 * behind a TLS-terminating proxy the login form answered 403, because Astro built the request
 * URL as `http://<host>` and its origin check compared that with the browser's
 * `Origin: https://<host>`. This file pins the configuration that fixes it, so a later edit
 * cannot widen it into trusting forwarded hosts without a red test.
 */
import { describe, expect, it } from 'vitest';

import config from '../../astro.config.mjs';

describe('astro.config security (epic 2 retro F1, 2026-12-22)', () => {
  it('keeps the origin check on', () => {
    expect(config.security?.checkOrigin).not.toBe(false);
  });

  it('trusts the forwarded scheme, https only', () => {
    const patterns = config.security?.allowedDomains ?? [];

    // a non-empty list is what makes Astro read `X-Forwarded-Proto` at all, and a pattern
    // naming a protocol restricts which forwarded schemes it accepts
    expect(patterns.length).toBeGreaterThan(0);
    expect(patterns.every((pattern) => pattern.protocol === 'https')).toBe(true);
  });

  it('trusts no forwarded host, whatever the proxy or a client sends', () => {
    const patterns = config.security?.allowedDomains ?? [];

    for (const pattern of patterns) {
      // a pattern with no hostname, or a wildcard one, would match real hosts
      expect(pattern.hostname).toBeTruthy();
      const hostname = pattern.hostname ?? '';
      expect(hostname.startsWith('*')).toBe(false);
      // URL parsing lower-cases hostnames, so a hostname that changes when parsed can never
      // be equal to a parsed one: Astro compares the two with `===`
      expect(new URL(`https://${hostname}`).hostname).not.toBe(hostname);
      // and no port pattern, which would let `X-Forwarded-Port` through
      expect(pattern.port).toBeUndefined();
    }
  });
});
