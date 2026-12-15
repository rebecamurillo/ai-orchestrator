/**
 * Where a successful login goes (ARCHITECTURE.md UI-4 "Logged out"): the page the guard turned
 * away, only when `next` names a path on this origin; anything else goes to `/`. The raw and the
 * decoded text are both checked, because a browser that follows `/%5Cevil` or `/%09/evil` may
 * normalise it into a scheme-relative address on another host.
 */
function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function refused(text: string): boolean {
  return text.includes('\\') || hasControl(text) || !text.startsWith('/') || text.startsWith('//');
}

export function safeNext(next: string | null, origin: string): string {
  if (next === null || next === '') return '/';
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return '/';
  }
  if (refused(next) || refused(decoded)) return '/';
  let url: URL;
  try {
    url = new URL(next, origin);
  } catch {
    return '/';
  }
  if (url.origin !== origin) return '/';
  // dot segments resolve to a fresh `//host` (`/.//evil` → `//evil`), a scheme-relative Location
  const target = url.pathname + url.search + url.hash;
  return refused(target) ? '/' : target;
}

export function loginAddress(pathAndQuery: string): string {
  return `/login?next=${encodeURIComponent(pathAndQuery)}`;
}
