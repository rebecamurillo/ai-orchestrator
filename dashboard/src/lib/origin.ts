/**
 * The Origin check on writes (ARCHITECTURE.md § 14 A-9). Astro's `security.checkOrigin` covers
 * form content types only, so JSON writes are checked here.
 */

export function parsePublicOrigin(value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (URL.canParse(value)) {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
  }
  // the value is not echoed: an error message is a log line
  throw new Error('GARDEN_PUBLIC_ORIGIN must be an absolute http or https URL');
}

/** An absent header (`null`) or a literal `"null"` Origin never matches. */
export function isAllowedOrigin(request: Request, publicOrigin: string | undefined): boolean {
  const origin = request.headers.get('origin');
  if (origin === null || origin === 'null') return false;
  return origin === (publicOrigin ?? new URL(request.url).origin);
}

export function needsOriginCheck(method: string): boolean {
  return method !== 'GET' && method !== 'HEAD';
}
