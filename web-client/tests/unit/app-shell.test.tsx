/**
 * The shell binder on the real `Shell.astro` markup (orchestrator-ui-rebuild 1-4, AC1): every
 * rail figure, the readout and the top-bar link come from one `$shell` value, as read.
 *
 * Astro cannot render a component under Vitest's jsdom environment, so the shell is rendered
 * in node and its markup loaded into a JSDOM document of the test's own.
 */
import { createRequire } from 'node:module';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import Shell from '../../src/layouts/Shell.astro';
import { applyShell, bindShell } from '../../src/lib/shell/app-shell';
import { emptyView, type ShellView } from '../../src/lib/shell/readout';
import { $poll } from '../../src/stores/poll';
import { $shell } from '../../src/stores/shell';

// jsdom ships no type declarations; this is the one constructor the test uses
const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string) => { window: { document: Document } };
};

const NOW = Date.UTC(2026, 11, 13, 14, 0, 0);
let html = '';
let document: Document;

beforeAll(async () => {
  const container = await AstroContainer.create();
  html = await container.renderToString(Shell, {
    props: { active: 'runs', title: 'RUNS' },
    slots: { default: '<p>BODY</p>' },
  });
});

beforeEach(() => {
  document = new JSDOM(html).window.document;
});

const el = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

function filled(overrides: Partial<ShellView> = {}): ShellView {
  return {
    ...emptyView(NOW - 20_000),
    board: {
      counts: { running: 3, queued: 1, needs_you: 2 },
      generated_at: new Date(NOW - 5_000).toISOString(),
    },
    initiatives: { ongoing: 4, need_you: 1, cancelled: 0, oldest_wait_at: null },
    lastOkAt: NOW - 5_000,
    ...overrides,
  };
}

describe('applyShell', () => {
  it('AC1: fills the rail, the readout and the top bar from one read', () => {
    applyShell(document, filled(), NOW);

    expect(el('nav-initiatives-count').textContent).toBe('4');
    expect(el('nav-initiatives-waiting').hidden).toBe(false);
    expect(el('nav-initiatives-waiting').textContent!.trim()).toBe('1 waiting on you');
    expect(el('nav-runs-count').textContent).toBe('3');
    expect(el('nav-runs-waiting').hidden).toBe(false);
    expect(el('nav-runs-waiting').textContent!.trim()).toBe('2 waiting on you');

    const readout = el('footer-readout');
    expect(readout.querySelector('[data-role="figures"]')!.textContent).toBe(
      '3 running · 1 queued · 2 waiting on you',
    );
    expect(readout.querySelector('[data-role="age"]')!.textContent).toBe('updated 5 s ago');
    expect(readout.querySelector('[data-role="age"]')!.hasAttribute('data-stale')).toBe(false);

    expect(el('topbar-runs-waiting').hidden).toBe(false);
    expect(el('topbar-runs-waiting').querySelector('[data-role="n"]')!.textContent).toBe('2');
    expect(el('nav-runs-waiting').querySelector('[data-role="n"]')!.textContent).toBe('2');
  });

  it('links the waiting lines to the waiting boards', () => {
    expect(el('nav-initiatives-waiting').getAttribute('href')).toBe(
      '/initiatives?filter=needs_you',
    );
    expect(el('nav-runs-waiting').getAttribute('href')).toBe('/');
    expect(el('topbar-runs-waiting').getAttribute('href')).toBe('/');
  });

  it('hides every waiting line and empties the counts when nothing waits', () => {
    applyShell(document, filled(), NOW);
    applyShell(
      document,
      filled({
        board: {
          counts: { running: 0, queued: 0, needs_you: 0 },
          generated_at: new Date(NOW).toISOString(),
        },
        initiatives: { ongoing: 0, need_you: 0, cancelled: 0, oldest_wait_at: null },
      }),
      NOW,
    );

    expect(el('nav-initiatives-waiting').hidden).toBe(true);
    expect(el('nav-runs-waiting').hidden).toBe(true);
    expect(el('topbar-runs-waiting').hidden).toBe(true);
    expect(el('nav-initiatives-count').textContent).toBe('');
    expect(el('nav-runs-count').textContent).toBe('');
  });

  it('shows the Initiatives failure sentence and leaves the Runs region alone', () => {
    const at = new Date(2026, 11, 13, 9, 5).getTime();
    applyShell(document, filled(), NOW);
    applyShell(document, filled({ initiativesError: { status: 502, at } }), NOW);

    expect(el('rail-initiatives-error').hidden).toBe(false);
    expect(el('rail-initiatives-error').textContent).toBe(
      'Initiatives counts could not be read. The orchestrator answered 502 at 09:05.',
    );
    expect(el('nav-initiatives-count').textContent).toBe('');
    expect(el('nav-initiatives-waiting').hidden).toBe(true);
    expect(el('rail-runs-error').hidden).toBe(true);
    expect(el('nav-runs-count').textContent).toBe('3');
    expect(el('nav-runs-waiting').hidden).toBe(false);
  });

  it('shows the Runs failure sentence, hides its figures and keeps the readout figures', () => {
    const at = new Date(2026, 11, 13, 9, 5).getTime();
    applyShell(document, filled({ boardError: { status: null, at } }), NOW);

    expect(el('rail-runs-error').hidden).toBe(false);
    expect(el('rail-runs-error').textContent).toBe(
      'Runs counts could not be read. The orchestrator did not answer at 09:05.',
    );
    expect(el('nav-runs-count').textContent).toBe('');
    expect(el('nav-runs-waiting').hidden).toBe(true);
    expect(el('topbar-runs-waiting').hidden).toBe(true);
    expect(el('footer-readout').querySelector('[data-role="figures"]')!.textContent).toBe(
      '3 running · 1 queued · 2 waiting on you',
    );
  });

  it('marks the readout stale past 60 s without a good read', () => {
    applyShell(document, filled({ lastOkAt: NOW - 61_000 }), NOW);
    const age = el('footer-readout').querySelector('[data-role="age"]')!;

    expect(age.textContent).toBe('updated 5 s ago — the instance is not answering');
    expect(age.hasAttribute('data-stale')).toBe(true);

    applyShell(document, filled(), NOW);
    expect(age.hasAttribute('data-stale')).toBe(false);
  });

  it('writes no style attribute and gives Metrics no count', () => {
    applyShell(document, filled(), NOW);

    expect(document.querySelectorAll('[style]')).toHaveLength(0);
    expect(el('nav-metrics').textContent!.trim()).toBe('Metrics');
  });

  it('is a no-op on a root without the shell markup', () => {
    const empty = document.createElement('div');
    expect(() => applyShell(empty, filled(), NOW)).not.toThrow();
  });
});

describe('bindShell', () => {
  it('applies the store on bind, on every change and on every tick', () => {
    $shell.set(filled());
    const unbind = bindShell(document);
    expect(el('nav-runs-count').textContent).toBe('3');

    $shell.set(
      filled({ initiatives: { ongoing: 9, need_you: 0, cancelled: 0, oldest_wait_at: null } }),
    );
    expect(el('nav-initiatives-count').textContent).toBe('9');

    el('nav-runs-count').textContent = 'x';
    $poll.set($poll.get() + 1);
    expect(el('nav-runs-count').textContent).toBe('3');

    unbind();
    el('nav-runs-count').textContent = 'x';
    $poll.set($poll.get() + 1);
    expect(el('nav-runs-count').textContent).toBe('x');
    $shell.set(emptyView(NOW));
  });
});
