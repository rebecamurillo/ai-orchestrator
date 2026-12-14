// @vitest-environment jsdom
/** The workspace header (orchestrator-ui-rebuild 3-2; EXPERIENCE § 5 Header). */
import { createElement, createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import WorkspaceHeader from '../../src/components/workspace/WorkspaceHeader';
import { detail, type Detail } from './initiative-fixtures';

afterEach(cleanup);

function mount(d: Detail = detail()) {
  const onCancel = vi.fn();
  const cancelRef = createRef<HTMLButtonElement>();
  render(createElement(WorkspaceHeader, { detail: d, cancelRef, onCancel }));
  return { onCancel, cancelRef };
}

describe('WorkspaceHeader', () => {
  it('crumb, title and project', () => {
    mount();
    const crumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    const link = screen.getByRole('link', { name: 'Initiatives' });
    expect(link.getAttribute('href')).toBe('/initiatives');
    expect(crumb.querySelector('[aria-current="page"]')?.textContent).toBe('familio-dessin-v2');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('familio-dessin-v2');
    expect(document.body.textContent).toContain('Familio');
    expect(document.querySelector('.kind-chip, [data-testid="kind-chip"]')).toBeNull();
  });

  it('Details opens the initiative facts and Escape closes them', () => {
    mount();
    const details = screen.getByRole('button', { name: 'Details' });
    expect(details.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(details);
    const pop = screen.getByRole('dialog', { name: 'Initiative details' });
    const rows = [...pop.querySelectorAll('tr')].map((tr) => [
      tr.querySelector('th')?.textContent,
      tr.querySelector('td')?.textContent,
    ]);
    expect(rows).toEqual([
      ['hub folder', 'initiatives/familio-dessin-v2'],
      ['package', 'orchestrator-default'],
      ['created', '2026-11-19'],
      ['workflows', 'spec (interactive) · build (auto)'],
    ]);
    fireEvent.keyDown(pop, { key: 'Enter' });
    expect(screen.getByRole('dialog', { name: 'Initiative details' })).toBeTruthy();
    fireEvent.keyDown(pop, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Cancel initiative… opens the dialog and holds the ref', () => {
    const { onCancel, cancelRef } = mount();
    const button = screen.getByTestId('ini-cancel');
    expect(button.textContent).toBe('Cancel initiative…');
    expect(cancelRef.current).toBe(button);
    fireEvent.click(button);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('no Cancel initiative… for a done or cancelled initiative', () => {
    mount(detail({ status: 'done' }));
    expect(screen.queryByTestId('ini-cancel')).toBeNull();
    cleanup();
    mount(detail({ status: 'cancelled' }));
    expect(screen.queryByTestId('ini-cancel')).toBeNull();
  });
});
