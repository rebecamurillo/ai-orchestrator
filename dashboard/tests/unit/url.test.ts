/**
 * The registry's URL rule (story 2.3 AC17): absolute http or https, no credentials, query or
 * fragment, one trailing slash removed.
 */
import { describe, expect, it } from 'vitest';

import { normalizeUrl } from '../../src/lib/url';

const REFUSED = { ok: false, message: 'Use an http or https address.' };

describe('normalizeUrl', () => {
  it.each([
    ['http://h:8000/', 'http://h:8000'],
    ['https://h/x/', 'https://h/x'],
    ['http://h:8000', 'http://h:8000'],
    ['  https://orchestrator.example/  ', 'https://orchestrator.example'],
    ['HTTP://H.Example:80/', 'http://h.example'],
    ['http://127.0.0.1:8010/api/', 'http://127.0.0.1:8010/api'],
  ])('accepts %j as %j', (raw, url) => {
    expect(normalizeUrl(raw)).toEqual({ ok: true, url });
  });

  it.each([
    'javascript:alert(1)',
    'ftp://x',
    'http://u:p@h',
    'http://u@h',
    'http://h/?a=1',
    'http://h/?',
    'http://h/#f',
    'http://h/#',
    'not a url',
    '',
    '/relative',
    'file:///etc/passwd',
  ])('refuses %j', (raw) => {
    expect(normalizeUrl(raw)).toEqual(REFUSED);
  });
});
