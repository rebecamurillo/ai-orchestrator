/**
 * The layout every guarded route renders inside (UX-DR3).
 *
 * `components.test.ts` renders the three shell parts on their own; what only shows up when
 * they are assembled is the composition — that the page slot lands inside `main`, that the
 * document carries a language and a title, and that the counts the caller passes reach the
 * rail and the footer rather than one of them. A shell that dropped its slot would leave
 * every screen blank with every component test still green.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, expect, it } from 'vitest';

import Shell from '../../src/layouts/Shell.astro';

let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

function render(props: Record<string, unknown> = {}, slot = '<p data-testid="page">BODY</p>') {
  return container.renderToString(Shell, {
    props: { active: 'runs', title: 'RUNS', ...props },
    slots: { default: slot },
  });
}

it('renders a document with the surface title in its <title>', async () => {
  const html = await render();

  expect(html).toContain('<html lang="en"');
  expect(html).toContain('RUNS · ai-orchestrator');
});

// Revised for orchestrator-ui-rebuild 1-4, 2026-12-13: the readout moved into the rail, the
// Shell takes no count props (the counts are read live, see `app-shell.test.tsx`), and a phone
// top bar opens the rail.
it('puts the shell parts around the page slot, the readout inside the rail', async () => {
  const html = await render();
  const readout = html.indexOf('data-testid="footer-readout"');

  expect(html).toContain('data-testid="nav-runs"');
  expect(html).toContain('data-testid="surface-title"');
  expect(readout).toBeGreaterThan(html.indexOf('<nav'));
  expect(readout).toBeLessThan(html.indexOf('</nav>'));
  expect(html).toMatch(/<main[^>]*>\s*<p data-testid="page">BODY<\/p>\s*<\/main>/);
});

it('renders the phone top bar with a Menu button controlling the rail', async () => {
  const html = await render();

  expect(html).toContain('data-testid="topbar"');
  const menu = html.match(/<button[^>]*data-testid="topbar-menu"[^>]*>/)![0];
  expect(menu).toContain('aria-controls="rail"');
  expect(menu).toContain('aria-expanded="false"');
  expect(html).toMatch(/<nav[^>]*id="rail"|<nav[^>]*\sid="rail"/);
  expect(html.indexOf('data-testid="topbar"')).toBeLessThan(html.indexOf('<nav'));
});

it('takes no count props: the waiting lines are hidden and the readout reads pre-read', async () => {
  const html = await render({ needsYou: 3, running: 2, queued: 1 });

  for (const id of ['nav-initiatives-waiting', 'nav-runs-waiting', 'topbar-runs-waiting']) {
    expect(html).toMatch(new RegExp(`<a[^>]*data-testid="${id}"[^>]*\\shidden[\\s>=]`));
  }
  expect(html.replace(/<[^>]+>/g, '')).toContain(
    '— running · — queued · — waiting on you · not read yet',
  );
  expect(html).not.toContain('need you');
});

// Additions for orchestrator-ui-rebuild 1-3, 2026-12-13 (the theme control and the pre-paint
// theme script).
it('ends the rail with the Theme group, after the last CONFIGURE item', async () => {
  const html = await render();
  const control = html.indexOf('data-testid="theme-control"');

  expect(control).toBeGreaterThan(html.indexOf('data-testid="nav-templates"'));
  expect(control).toBeLessThan(html.indexOf('</nav>'));
  expect(html.slice(control)).toMatch(/<legend[^>]*>Theme<\/legend>/);
});

it('carries the orch.theme script inside <head>', async () => {
  const html = await render();
  const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));

  expect(head).toContain('orch.theme');
});
