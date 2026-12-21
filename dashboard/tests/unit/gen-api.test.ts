/**
 * The drift gate of Garden's generated contract (G-4, AD-3), run as `make lint` runs it.
 * The Makefile test proves the recipe carries `--check`; this proves `--check` refuses.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../scripts/gen-api.mjs', import.meta.url));
const COMMITTED = fileURLToPath(new URL('../../src/api/schema.d.ts', import.meta.url));
const DRIFTED = '// GENERATED but edited by hand\nexport type Nope = never;\n';

function gen(...args: string[]): { status: number | null; stderr: string } {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: run.status, stderr: run.stderr };
}

const directories: string[] = [];
afterAll(() =>
  directories.forEach((directory) => rmSync(directory, { recursive: true, force: true })),
);

function scratch(contents: string): string {
  const directory = mkdtempSync(join(tmpdir(), 'garden-gen-api-'));
  directories.push(directory);
  const path = join(directory, 'schema.d.ts');
  writeFileSync(path, contents);
  return path;
}

it('accepts the committed file', () => {
  expect(gen('--check').status).toBe(0);
});

it('accepts a file that matches the contract', () => {
  const target = scratch(readFileSync(COMMITTED, 'utf8'));

  expect(gen('--check', '--output', target).status).toBe(0);
});

it('refuses a hand-edited file and names it', () => {
  const target = scratch(DRIFTED);

  const run = gen('--check', '--output', target);

  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain('schema.d.ts');
  expect(run.stderr).toContain('out of date');
});

it('does not repair the file it is checking', () => {
  const target = scratch(DRIFTED);

  gen('--check', '--output', target);

  expect(readFileSync(target, 'utf8')).toBe(DRIFTED);
});

it('regenerates the file when not checking', () => {
  const target = scratch(DRIFTED);

  expect(gen('--output', target).status).toBe(0);
  expect(readFileSync(target, 'utf8')).toBe(readFileSync(COMMITTED, 'utf8'));
});
