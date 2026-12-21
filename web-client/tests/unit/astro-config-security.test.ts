/**
 * Issue #81: behind a TLS-terminating proxy the login form answered 403, because Astro built
 * the request URL as `http://<host>` and its origin check compared that with the browser's
 * `Origin: https://<host>`. The behaviour is proved end to end against the built server in
 * `tests/e2e/login-behind-proxy.spec.ts`; this file pins the configuration that produces it,
 * so a later edit cannot widen it into trusting forwarded hosts without a red test.
 */
import { describe, expect, it } from 'vitest';

import config from '../../astro.config.mjs';

describe('astro.config security (issue #81, 2026-12-21)', () => {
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
