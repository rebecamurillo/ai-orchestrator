/**
 * The Garden session (G-6). The cookie is `base64url(payload).hmac-sha256-hex(secret, that)`,
 * the payload `{ iat, token_sha256 }`: a changed `GARDEN_TOKEN` or a 30-day-old cookie ends the
 * session, and nothing is stored server side. Pure; settings are arguments.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'garden_session';

export const SESSION_MAX_AGE_SECONDS = 2_592_000;

export type SessionPayload = { iat: number; token_sha256: string };

const COOKIE_SHAPE = /^([A-Za-z0-9_-]+)\.([0-9a-f]{64})$/;

// every constant-time comparison runs over sha256 digests: `timingSafeEqual` throws on unequal
// lengths, and checking the length first would leak it
function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function constantTimeEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

function signature(encoded: string, secret: string): string {
  return createHmac('sha256', secret).update(encoded).digest('hex');
}

export function tokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function sign(payload: SessionPayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encoded}.${signature(encoded, secret)}`;
}

function parse(encoded: string): unknown {
  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
}

/** Never throws, never says why: every refusal is "no session". */
export function verify(
  cookie: string | undefined,
  secret: string,
  expected: { token: string; now: number },
): boolean {
  // `createHmac` accepts an empty key, so without this a missing secret would accept forgeries
  if (secret.length === 0) return false;

  const match = cookie === undefined ? null : COOKIE_SHAPE.exec(cookie);
  if (!match) return false;
  const [, encoded, presented] = match as unknown as [string, string, string];
  if (!constantTimeEqual(presented, signature(encoded, secret))) return false;

  const payload = parse(encoded);
  if (typeof payload !== 'object' || payload === null) return false;
  const { iat, token_sha256: hash } = payload as Partial<Record<keyof SessionPayload, unknown>>;
  if (typeof iat !== 'number' || !Number.isSafeInteger(iat)) return false;
  if (typeof hash !== 'string') return false;

  const age = expected.now - iat;
  if (age < 0 || age > SESSION_MAX_AGE_SECONDS * 1000) return false;

  return constantTimeEqual(hash, tokenHash(expected.token));
}

/** An empty expected token matches nothing: a missing credential fails closed. */
export function tokenMatches(presented: string, expected: string): boolean {
  if (expected === '') return false;
  return constantTimeEqual(presented, expected);
}

function cookieHeader(value: string, maxAge: number, secure: boolean): string {
  const header = `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
  // over plain http a browser discards a Secure cookie, which would look like a login that does nothing
  return secure ? `${header}; Secure` : header;
}

export function sessionCookieHeader(value: string, secure: boolean): string {
  return cookieHeader(value, SESSION_MAX_AGE_SECONDS, secure);
}

export function clearedCookieHeader(secure: boolean): string {
  return cookieHeader('', 0, secure);
}
