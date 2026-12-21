/**
 * Garden's half of AD-18's "every source module has a test module": a module under
 * `src/lib`, `src/stores`, `src/instances`, `src/islands` or `src/components` with nothing
 * under `tests/unit/` naming it fails `pnpm lint`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../scripts/check-test-pairs.mjs', import.meta.url));
const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url));

let root: string;

function write(relative: string, contents = ''): void {
  const path = join(root, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

function check(src = join(root, 'src'), tests = join(root, 'tests', 'unit')) {
  const run = spawnSync(process.execPath, [SCRIPT, '--src', src, '--tests', tests], {
    encoding: 'utf8',
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

afterEach(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'garden-test-pairs-'));
  write('src/lib/session.ts', 'export const value = 1;\n');
  write('tests/unit/session.test.ts', "import { value } from '../../src/lib/session';\n");
});

it('accepts a tree where every module is named by a test', () => {
  const run = check();

  expect(run.status).toBe(0);
  expect(run.stdout).toContain('1 module');
});

it('refuses a module no test names, and names it', () => {
  write('src/lib/orphan.ts', 'export const other = 2;\n');

  const run = check();

  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain('src/lib/orphan.ts');
});

it.each([
  'src/stores/a.ts',
  'src/instances/client.ts',
  'src/islands/Map.tsx',
  'src/components/b.tsx',
])('covers %s', (module) => {
  write(module, 'export const x = 1;\n');

  const run = check();

  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain(module);
});

it('accepts a module named by a package-relative path rather than imported', () => {
  write('src/instances/client.ts', 'export const read = 1;\n');
  write(
    'tests/unit/boundary.test.ts',
    "const file = 'src/instances/client.ts';\nexport { file };\n",
  );

  expect(check().status).toBe(0);
});

it('leaves out declarations, pages and directories outside the five', () => {
  write('src/api/schema.d.ts', 'export type Nope = never;\n');
  write('src/pages/index.astro', '<p>page</p>\n');
  write('src/middleware.ts', 'export const onRequest = 1;\n');
  write('src/lib/env.d.ts', '');

  expect(check().status).toBe(0);
});

it('does not count a module imported only by another source module', () => {
  write('src/lib/session.ts', "import { hidden } from './hidden';\nexport const value = hidden;\n");
  write('src/lib/hidden.ts', 'export const hidden = 5;\n');

  const run = check();

  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain('src/lib/hidden.ts');
});

it('reports a missing tree rather than passing', () => {
  const run = check(join(root, 'nowhere'));

  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain('nowhere');
});

it('is part of the lint gate rather than a script nothing calls', () => {
  const scripts = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')).scripts;

  expect(scripts.lint).toContain('scripts/check-test-pairs.mjs');
});

it('passes over this package, the way `pnpm lint` runs it', () => {
  const run = check(join(PACKAGE_ROOT, 'src'), join(PACKAGE_ROOT, 'tests', 'unit'));

  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
});
