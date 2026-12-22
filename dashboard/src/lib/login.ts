import { clearedCookieHeader, sessionCookieHeader, sign, tokenHash, tokenMatches } from './session';

function isHttps(request: Request): boolean {
  return new URL(request.url).protocol === 'https:';
}

/** The 302 that opens a session, or `null` when the token is not accepted. Logs nothing (BR-14). */
export function attemptLogin(
  form: FormData,
  request: Request,
  settings: { token: string; sessionSecret: string },
  now: number,
): Response | null {
  const presented = form.get('token');
  if (typeof presented !== 'string' || !tokenMatches(presented, settings.token)) return null;
  const value = sign({ iat: now, token_sha256: tokenHash(settings.token) }, settings.sessionSecret);
  return new Response(null, {
    status: 302,
    headers: { Location: '/', 'Set-Cookie': sessionCookieHeader(value, isHttps(request)) },
  });
}

export function logoutResponse(request: Request): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: '/login', 'Set-Cookie': clearedCookieHeader(isHttps(request)) },
  });
}
