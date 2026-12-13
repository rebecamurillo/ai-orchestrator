/**
 * `src/lib/state-map.ts` (orchestrator-ui-rebuild story 2, UI-1): every stored status value
 * lands in one of the eight states. The expected states are written out here from
 * ARCHITECTURE.md UI-1, not read back from the implementation.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { components } from '../../src/api/schema';
import StateBadge from '../../src/components/state/StateBadge';
import {
  type StateName,
  STATE_WORDS,
  initiativeState,
  initiativeStepState,
  runState,
  stateOfString,
  stepState,
  storyCellState,
  tokenState,
  wordOf,
  workflowState,
} from '../../src/lib/state-map';

type RunStatus = components['schemas']['RunSummaryOut']['status'];
type StepStatus = components['schemas']['DrawerAttemptOut']['status'];
type InitiativeStatus = components['schemas']['InitiativeDetailOut']['status'];
type InitiativeStepStatus = components['schemas']['DetailStepOut']['status'];
type WorkflowStatus = components['schemas']['DetailWorkflowOut']['status'];

const RUN = [
  ['queued', 'queued'],
  ['running', 'running'],
  ['needs_you', 'waiting'],
  ['done', 'done'],
  ['failed', 'failed'],
  ['cancelled', 'cancelled'],
] as const satisfies readonly (readonly [RunStatus, StateName])[];

const STEP = [
  ['planned', 'to-come'],
  ['queued', 'queued'],
  ['running', 'running'],
  ['done', 'done'],
  ['blocked', 'waiting'],
  ['checkpoint', 'waiting'],
  ['error', 'failed'],
  ['skipped', 'skipped'],
] as const satisfies readonly (readonly [StepStatus, StateName])[];

const INITIATIVE = [
  ['running', 'running'],
  ['waiting for her', 'waiting'],
  ['failed', 'failed'],
  ['done', 'done'],
  ['cancelled', 'cancelled'],
] as const satisfies readonly (readonly [InitiativeStatus, StateName])[];

const INITIATIVE_STEP = [
  ['planned', 'to-come'],
  ['running', 'running'],
  ['waiting for her', 'waiting'],
  ['done', 'done'],
  ['skipped', 'skipped'],
  ['failed', 'failed'],
] as const satisfies readonly (readonly [InitiativeStepStatus, StateName])[];

const WORKFLOW = [...RUN, [null, 'to-come']] as const satisfies readonly (readonly [
  WorkflowStatus,
  StateName,
])[];

// A value the generated union gains and these lists lack makes `Exclude<…>` non-never, and
// this assignment fails `tsc`, so the test has to state the new value's UI-1 state. The
// target must be `never`: `never` is assignable to anything, so the reverse never fails.
type Missing<Union, List extends readonly (readonly [unknown, unknown])[]> = Exclude<
  Union,
  List[number][0]
>;
const covered: [never, never, never, never, never] = [] as unknown as [
  Missing<RunStatus, typeof RUN>,
  Missing<StepStatus, typeof STEP>,
  Missing<InitiativeStatus, typeof INITIATIVE>,
  Missing<InitiativeStepStatus, typeof INITIATIVE_STEP>,
  Missing<WorkflowStatus, typeof WORKFLOW>,
];

describe('the lists cover each generated union, once per value', () => {
  it.each([
    ['run', RUN, 6],
    ['step', STEP, 8],
    ['initiative', INITIATIVE, 5],
    ['initiative step', INITIATIVE_STEP, 6],
    ['workflow', WORKFLOW, 7],
  ] as const)('%s', (_name, list, size) => {
    expect(new Set(list.map(([value]) => value)).size).toBe(size);
    expect(list).toHaveLength(size);
    expect(covered).toBeDefined();
  });
});

describe.each(RUN)('run status %s', (value, state) => {
  it(`is ${state}`, () => expect(runState(value)).toBe(state));
});

describe.each(STEP)('step status %s', (value, state) => {
  it(`is ${state}`, () => expect(stepState(value)).toBe(state));
  it(`is ${state} when read as a plain string`, () => expect(stateOfString(value)).toBe(state));
});

describe.each(INITIATIVE)('initiative status %s', (value, state) => {
  it(`is ${state}`, () => expect(initiativeState(value)).toBe(state));
});

describe.each(INITIATIVE_STEP)('initiative step status %s', (value, state) => {
  it(`is ${state}`, () => expect(initiativeStepState(value)).toBe(state));
});

describe.each(WORKFLOW)('workflow status %s', (value, state) => {
  it(`is ${state}`, () => expect(workflowState(value)).toBe(state));
});

describe('stateOfString', () => {
  it('keeps an unknown word raw', () => {
    expect(stateOfString('something-new')).toEqual({ raw: 'something-new' });
  });

  it('keeps an inherited property name raw', () => {
    expect(stateOfString('toString')).toEqual({ raw: 'toString' });
    expect(stateOfString('__proto__')).toEqual({ raw: '__proto__' });
  });
});

describe('wordOf', () => {
  it('names each state in words', () => {
    expect(STATE_WORDS).toEqual({
      running: 'running',
      waiting: 'waiting on you',
      failed: 'failed',
      done: 'done',
      queued: 'queued',
      cancelled: 'cancelled',
      skipped: 'skipped',
      'to-come': 'to come',
    });
    expect(wordOf('waiting')).toBe('waiting on you');
    expect(wordOf('to-come')).toBe('to come');
  });

  it('gives a raw value its own word', () => {
    expect(wordOf({ raw: 'something-new' })).toBe('something-new');
  });
});

it('story cell states map into the eight states', () => {
  for (const [runStatus] of RUN) {
    expect(storyCellState('done', runStatus)).toBe('done');
    expect(storyCellState('skipped', runStatus)).toBe('skipped');
    expect(storyCellState('future', runStatus)).toBe('to-come');
    expect(storyCellState('current', runStatus)).toBe(runState(runStatus));
  }
  expect(storyCellState('current', 'running')).toBe('running');
  expect(storyCellState('current', 'needs_you')).toBe('waiting');
  expect(storyCellState('current', 'failed')).toBe('failed');
  for (const [value, state] of STEP) expect(storyCellState(value, 'running')).toBe(state);
  expect(storyCellState('something-new', 'running')).toEqual({ raw: 'something-new' });
});

const STATE_CSS = fileURLToPath(new URL('../../src/components/state/state.css', import.meta.url));

/** `data-state` value → the `color` its rule in `state.css` sets. */
function stateColours(css: string): Map<string, string> {
  const colours = new Map<string, string>();
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, selectors, body] of withoutComments.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const color = /(?<![\w-])color\s*:\s*([^;]+)/.exec(body!)?.[1]?.trim();
    if (!color) continue;
    for (const [, state] of selectors!.matchAll(/\[data-state=['"]([^'"]+)['"]\]/g)) {
      colours.set(state!, color);
    }
  }
  return colours;
}

it('AC2: an unknown string renders its raw word in the idle colour, with no mark', () => {
  const html = renderToStaticMarkup(
    createElement(StateBadge, { shown: stateOfString('something-new') }),
  );

  expect(html).toContain('something-new');
  expect(html).not.toContain('<svg');
  expect(html).toContain('data-state="raw"');
  expect(stateColours(readFileSync(STATE_CSS, 'utf8')).get('raw')).toBe('var(--color-idle)');
});

// orchestrator-ui-rebuild 1-5, 2026-12-13 (Operator answer, park 3): `tokenState` maps a
// token to a state inside this one module (UI-1); the module still reads no payload `.token`
// field and never returns or exposes a token string — the token map is a total Record over
// `StepToken` whose values are states.
it('never reads a payload token field', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../../src/lib/state-map.ts', import.meta.url)),
    'utf8',
  );

  expect(source).not.toMatch(/\.token\b/);
  expect(source).toMatch(/const STEP_TOKEN: Record<StepToken, StateName> = \{/);
  const states = Object.keys(STATE_WORDS);
  for (const code of ['QUE', 'RUN', 'BLK', 'CHK', 'DON', 'ERR', 'CAN', 'SKP']) {
    const shown = tokenState(code);
    expect(states).toContain(shown);
    expect(wordOf(shown)).not.toContain(code);
  }
});

// orchestrator-ui-rebuild 1-5, 2026-12-13: the Projects runs list carries a token and no status.
describe('tokenState', () => {
  it.each([
    ['QUE', 'queued'],
    ['RUN', 'running'],
    ['BLK', 'waiting'],
    ['CHK', 'waiting'],
    ['DON', 'done'],
    ['ERR', 'failed'],
    ['CAN', 'cancelled'],
    ['SKP', 'skipped'],
  ] as const)('maps %s to %s', (code, state) => expect(tokenState(code)).toBe(state));

  it('shows an unknown code as its raw word', () => {
    expect(tokenState('XYZ')).toEqual({ raw: 'XYZ' });
  });

  it('keeps an inherited name raw', () => {
    expect(tokenState('toString')).toEqual({ raw: 'toString' });
  });
});
