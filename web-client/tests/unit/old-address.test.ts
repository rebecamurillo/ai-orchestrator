/**
 * The beta.7 addresses and what they still mean (orchestrator-ui-rebuild story 2-7, AC1-AC5,
 * AC9; ARCHITECTURE.md UI-4).
 */
import { describe, expect, it } from 'vitest';

import {
  newSearch,
  redirect,
  runRedirect,
  stepRedirect,
  TAB_MEANING,
} from '../../src/lib/run/old-address';

const ID = '0193a000-0000-7000-8000-0000000000c4';

describe('newSearch', () => {
  it('maps each old tab to the view it meant', () => {
    expect(newSearch('?tab=steps')).toBe('?tab=steps');
    expect(newSearch('?tab=gate')).toBe('?tab=history');
    expect(newSearch('?tab=session')).toBe('?tab=now');
    // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
    expect(TAB_MEANING).toEqual({
      steps: 'steps',
      gate: 'history',
      session: 'now',
    });
  });

  // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
  it('sends tab=metrics with view, metrics, v and recalculate to the metrics page', () => {
    expect(runRedirect(ID, '?tab=metrics&view=chart&metrics=all&v=2')).toBe(
      `/runs/${ID}/metrics?view=chart&metrics=all&v=2`,
    );
    expect(runRedirect(ID, '?tab=metrics&recalculate=1')).toBe(`/runs/${ID}/metrics?recalculate=1`);
  });

  it('drops an unknown tab and keeps every other parameter in order', () => {
    expect(newSearch('?a=1&tab=bogus&b=2')).toBe('?a=1&b=2');
    expect(newSearch('?tab=bogus')).toBe('');
    expect(newSearch('?x=1&y=2')).toBe('?x=1&y=2');
  });

  it('answers an empty search with nothing', () => {
    expect(newSearch('')).toBe('');
    expect(newSearch('?')).toBe('');
  });
});

describe('runRedirect and stepRedirect', () => {
  it('points the run address at /runs/{id}, query kept', () => {
    expect(runRedirect(ID, '?x=1')).toBe(`/runs/${ID}?x=1`);
    expect(runRedirect(ID, '')).toBe(`/runs/${ID}`);
    expect(runRedirect(ID, '?tab=gate')).toBe(`/runs/${ID}?tab=history`);
  });

  it('passes the step remainder through still encoded, dot-index or bracket', () => {
    expect(stepRedirect(ID, 'epics.0.stories.0.build', '')).toBe(
      `/runs/${ID}/steps/epics.0.stories.0.build`,
    );
    const bracket = encodeURIComponent('epics[0].stories[0].build');
    expect(stepRedirect(ID, bracket, '?tab=session')).toBe(`/runs/${ID}/steps/${bracket}?tab=now`);
  });
});

describe('redirect', () => {
  it('answers 308 with the location and no-store', () => {
    const response = redirect(`/runs/${ID}`);
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(`/runs/${ID}`);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
