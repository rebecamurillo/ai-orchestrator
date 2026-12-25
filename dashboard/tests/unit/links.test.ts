/**
 * `src/lib/links.ts` (story 3.6, AC4; PRD AC-11, P-5; ARCHITECTURE G-9): the one address the
 * card's "Open in orchestrator" link opens — the Run, or its parked step — on the instance's
 * `web_url`, with nothing appended.
 */
import { describe, expect, it } from 'vitest';

import { LINK_ATTRS, openLink, runLink, stepLink } from '../../src/lib/links';
import type { RunningCharacter, WaitingCharacter } from '../../src/lib/world';

const RUN = '01900000-0000-7000-8000-000000000001';

const running: RunningCharacter = {
  key: 'k1',
  run_id: RUN,
  run_label: 'Run one',
  cost_usd: '6.40',
  step_path: 'build',
  step_label: 'Build',
  story_id: '1.2',
  story_title: null,
  model: 'model-a',
  started_at: null,
  state: 'running',
};

function waiting(step_path: string | null): WaitingCharacter {
  return {
    key: 'k2',
    run_id: RUN,
    run_label: 'Run one',
    cost_usd: null,
    step_path,
    step_label: 'Review',
    since: null,
    reason: null,
    state: 'waiting',
  };
}

describe('links', () => {
  it.each(['https://orch.example', 'https://orch.example/', 'https://orch.example//'])(
    'builds the G-9 addresses on %s',
    (base) => {
      expect(runLink(base, RUN)).toBe(`https://orch.example/runs/${RUN}`);
      expect(stepLink(base, RUN, 'build[0]/review')).toBe(
        `https://orch.example/runs/${RUN}/steps/build%5B0%5D%2Freview`,
      );
      expect(openLink(base, running, 'prod').href).toBe(`https://orch.example/runs/${RUN}`);
      expect(openLink(base, waiting('build[0]/review'), 'prod').href).toBe(
        `https://orch.example/runs/${RUN}/steps/build%5B0%5D%2Freview`,
      );
      expect(openLink(base, waiting(null), 'prod').href).toBe(`https://orch.example/runs/${RUN}`);
    },
  );

  it('encodes a served run id so it cannot add a query, fragment or path', () => {
    expect(runLink('https://o.example', '../x?t=1#f')).toBe(
      'https://o.example/runs/..%2Fx%3Ft%3D1%23f',
    );
    expect(stepLink('https://o.example', 'a/b', 'c')).toBe('https://o.example/runs/a%2Fb/steps/c');
  });

  it('encodes brackets, slashes and spaces in a step path', () => {
    expect(stepLink('https://o.example', RUN, 'a b/[c]')).toBe(
      `https://o.example/runs/${RUN}/steps/a%20b%2F%5Bc%5D`,
    );
  });

  it('appends no query, fragment, credential or token', () => {
    const hrefs = [
      openLink('https://orch.example/', running, 'prod').href,
      openLink('https://orch.example/', waiting('build[0]/review'), 'prod').href,
      openLink('https://orch.example/', waiting(null), 'prod').href,
    ];
    for (const href of hrefs) {
      for (const forbidden of ['?', '#', '@', 'token', 'Bearer']) {
        expect(href).not.toContain(forbidden);
      }
    }
  });

  it('opens in a new tab without an opener or referrer', () => {
    expect(LINK_ATTRS).toEqual({ target: '_blank', rel: 'noopener noreferrer' });
  });

  it('words the line for the run, the parked step and a dependency park', () => {
    expect(openLink('https://o.example', running, 'prod').line).toBe(
      'Opens the run on prod in a new tab; you log in there.',
    );
    expect(openLink('https://o.example', waiting('review'), 'prod').line).toBe(
      'Opens the parked step on prod in a new tab; you log in there.',
    );
    expect(openLink('https://o.example', waiting(null), 'prod').line).toBe(
      'Opens the run on prod in a new tab; you log in there.',
    );
  });
});
