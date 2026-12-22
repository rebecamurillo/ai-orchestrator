/**
 * The registry's URL rule (G-6): an absolute http or https address with no credentials, query
 * or fragment, one trailing slash removed. Every address comparison is made on its result.
 */
export type NormalizedUrl = { ok: true; url: string } | { ok: false; message: string };

const REFUSED: NormalizedUrl = { ok: false, message: 'Use an http or https address.' };

export function normalizeUrl(raw: string): NormalizedUrl {
  const text = raw.trim();
  // a lone `?` or `#` parses to an empty `search` or `hash`, so the text itself is checked
  if (text.includes('?') || text.includes('#') || !URL.canParse(text)) return REFUSED;
  const url = new URL(text);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return REFUSED;
  if (url.username !== '' || url.password !== '') return REFUSED;
  const href = url.href;
  return { ok: true, url: href.endsWith('/') ? href.slice(0, -1) : href };
}
