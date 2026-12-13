/**
 * The pre-paint theme script (UI-5, AC2): it runs before any bundle, so it is checked twice —
 * executed against fakes for what it decides, and located in the rendered shell for where it
 * sits.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import Shell from '../../src/layouts/Shell.astro';
import { themeScript } from '../../src/stores/prefs';

function run(getItem: (key: string) => string | null): { set: [string, string][]; keys: string[] } {
  const set: [string, string][] = [];
  const keys: string[] = [];
  const fakeStorage = {
    getItem(key: string) {
      keys.push(key);
      return getItem(key);
    },
  };
  const fakeDocument = {
    documentElement: {
      setAttribute(name: string, value: string) {
        set.push([name, value]);
      },
    },
  };
  new Function('localStorage', 'document', themeScript())(fakeStorage, fakeDocument);
  return { set, keys };
}

describe('themeScript()', () => {
  it.each(['light', 'dark', 'system'])('a stored %s becomes data-theme', (value) => {
    const { set, keys } = run(() => value);

    expect(keys).toEqual(['orch.theme']);
    expect(set).toEqual([['data-theme', value]]);
  });

  it.each([['blue'], [''], ['LIGHT'], [null]])('a stored %s becomes system', (value) => {
    expect(run(() => value).set).toEqual([['data-theme', 'system']]);
  });

  it('a throwing getItem becomes system', () => {
    const { set } = run(() => {
      throw new Error('blocked');
    });

    expect(set).toEqual([['data-theme', 'system']]);
  });

  it('names the key and imports nothing', () => {
    const source = themeScript();

    expect(source).toContain('orch.theme');
    expect(source).not.toMatch(/\bimport\b|=>|\blet\b|\bconst\b/);
  });
});

it('sits inside <head>, before any module script or island (AC2)', async () => {
  const container = await AstroContainer.create();
  const html = await container.renderToString(Shell, {
    props: { active: 'runs', title: 'RUNS' },
    slots: { default: '<p>BODY</p>' },
  });

  const head = html.indexOf('<head>');
  const headEnd = html.indexOf('</head>');
  const script = html.indexOf('orch.theme');

  expect(head).toBeGreaterThanOrEqual(0);
  expect(script).toBeGreaterThan(head);
  expect(script).toBeLessThan(headEnd);
  for (const marker of ['type="module"', '<astro-island']) {
    const at = html.indexOf(marker);
    if (at !== -1) expect(script).toBeLessThan(at);
  }
});
