/** Story 10.1: the Initiatives rail item (EXPERIENCE § 2b, 2026-11-22). */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, describe, expect, it } from 'vitest';

import AppRail from '../../src/components/AppRail.astro';
import Shell from '../../src/layouts/Shell.astro';

let container: AstroContainer;
beforeAll(async () => {
  container = await AstroContainer.create();
});

const rail = (props: Record<string, unknown>) => container.renderToString(AppRail, { props });
const item = (html: string, id: string) =>
  html.match(new RegExp(`<a[^>]*nav-${id}"[\\s\\S]*?</a>`))![0];

// Revised for orchestrator-ui-rebuild 1-4, 2026-12-13: the rail takes no count props; the
// count and the "waiting on you" line are server-rendered empty and hidden, and filled from the
// live read (`app-shell.test.tsx` asserts the filled figures).
const waitingLine = (html: string, id: string) =>
  html.match(new RegExp(`<a[^>]*data-testid="${id}"[^>]*>`))![0];

describe('AppRail Initiatives item', () => {
  it('AC1: first item, with an empty count and a hidden waiting line', async () => {
    const html = await rail({ active: 'runs' });
    expect(html.indexOf('nav-initiatives"')).toBeGreaterThan(-1);
    expect(html.indexOf('nav-initiatives"')).toBeLessThan(html.indexOf('nav-runs"'));
    const a = item(html, 'initiatives');
    expect(a).toContain('href="/initiatives"');
    expect(a).toMatch(/data-testid="nav-initiatives-count"[^>]*><\/span>/);
    const line = waitingLine(html, 'nav-initiatives-waiting');
    expect(line).toContain('href="/initiatives?filter=needs_you"');
    expect(line).toMatch(/\shidden[\s>=]/);
  });

  it('AC2: no "need you" wording in the server render', async () => {
    const html = await rail({ active: 'runs' });
    expect(html).not.toContain('need you');
    expect(html).not.toContain('nav-initiatives-needs-you');
  });

  it('AC2: only the active item is current', async () => {
    const html = await rail({ active: 'initiatives' });
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(item(html, 'initiatives')).toContain('aria-current="page"');
  });

  it('AC2: Shell renders the same Initiatives structure', async () => {
    const html = await container.renderToString(Shell, {
      props: { active: 'initiatives', title: 'INITIATIVES' },
    });
    expect(item(html, 'initiatives')).toContain('aria-current="page"');
    expect(item(html, 'initiatives')).toMatch(/data-testid="nav-initiatives-count"[^>]*><\/span>/);
    expect(waitingLine(html, 'nav-initiatives-waiting')).toMatch(/\shidden[\s>=]/);
  });

  it('renders the Runs waiting line to the Runs board, hidden', async () => {
    const html = await rail({ active: 'runs' });
    const line = waitingLine(html, 'nav-runs-waiting');
    expect(line).toContain('href="/"');
    expect(line).toMatch(/\shidden[\s>=]/);
  });
});
