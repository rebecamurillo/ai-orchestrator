/**
 * The guard (G-6, ARCHITECTURE.md § 14 A-9). The Origin check runs before the exemptions, so a
 * cross-origin `POST /login` is refused rather than logged in.
 */
import type { MiddlewareHandler } from 'astro';
import { GARDEN_PUBLIC_ORIGIN, GARDEN_SESSION_SECRET, GARDEN_TOKEN } from 'astro:env/server';
import { defineMiddleware } from 'astro:middleware';

import { isAllowedOrigin, needsOriginCheck, parsePublicOrigin } from './lib/origin';
import { SESSION_COOKIE, verify } from './lib/session';

function refusal(status: number, title: string): Response {
  return new Response(JSON.stringify({ title }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function isExempt(method: string, pathname: string): boolean {
  if (pathname === '/login') return true;
  return pathname === '/api/health' && (method === 'GET' || method === 'HEAD');
}

export function createGuard(settings: {
  token: string;
  sessionSecret: string;
  publicOrigin: string | undefined;
  now?: () => number;
}): MiddlewareHandler {
  const origin = parsePublicOrigin(settings.publicOrigin);
  const now = settings.now ?? Date.now;

  return async (context, next) => {
    const { request, url } = context;
    let response: Response;
    if (needsOriginCheck(request.method) && !isAllowedOrigin(request, origin)) {
      response = refusal(403, 'forbidden origin');
    } else if (
      isExempt(request.method, url.pathname) ||
      verify(context.cookies.get(SESSION_COOKIE)?.value, settings.sessionSecret, {
        token: settings.token,
        now: now(),
      })
    ) {
      response = await next();
    } else if (url.pathname.startsWith('/api/')) {
      response = refusal(401, 'unauthorized');
    } else {
      response = new Response(null, { status: 302, headers: { Location: '/login' } });
    }
    // every answer depends on the Cookie header; a shared cache must key on it. A route may
    // answer with immutable headers (`Response.redirect`, a `fetch` response): copy it first.
    try {
      response.headers.append('Vary', 'Cookie');
    } catch {
      response = new Response(response.body, response);
      response.headers.append('Vary', 'Cookie');
    }
    return response;
  };
}

export const onRequest = defineMiddleware(
  createGuard({
    token: GARDEN_TOKEN,
    sessionSecret: GARDEN_SESSION_SECRET,
    publicOrigin: GARDEN_PUBLIC_ORIGIN,
  }),
);
