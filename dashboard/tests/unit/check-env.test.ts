/**
 * Configuration is the environment (AD-20, G-6): every `astro:env` variable is listed in
 * `.env.example` and named in the README, and `scripts/check-env.mjs` — run by `pnpm lint` —
 * fails when the schema and the example differ.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, expect, it } from 'vitest';

import config from '../../astro.config.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/check-env.mjs', import.meta.url));
const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const EXAMPLE = join(PACKAGE_ROOT, '.env.example');
const README = join(PACKAGE_ROOT, 'README.md');

const SETTINGS = [
  'GARDEN_TOKEN',
  'GARDEN_SESSION_SECRET',
  'GARDEN_SECRET_KEY',
  'GARDEN_DATA_DIR',
  'GARDEN_PORT',
  'GARDEN_POLL_SECONDS',
  'GARDEN_PUBLIC_ORIGIN',
];

function checkEnv(...args: string[]) {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: PACKAGE_ROOT,
    encoding: 'utf8',
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

function exampleNames(text: string): string[] {
  return [...text.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]!);
}

function schemaNames(): string[] {
  return Object.keys(config.env?.schema ?? {});
}

const directories: string[] = [];
afterAll(() =>
  directories.forEach((directory) => rmSync(directory, { recursive: true, force: true })),
);

function scratchDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'garden-check-env-'));
  directories.push(directory);
  return directory;
}

function scratchConfig(names: string[]): string {
  const directory = scratchDirectory();
  const path = join(directory, 'astro.config.mjs');
  const schema = names.map((name) => `${name}: {}`).join(', ');
  writeFileSync(path, `export default { env: { schema: { ${schema} } } };\n`);
  return path;
}

it('passes over the committed schema and example', () => {
  const run = checkEnv();

  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
});

it('the schema and the example name exactly the seven settings', () => {
  expect(schemaNames().sort()).toEqual([...SETTINGS].sort());
  expect(exampleNames(readFileSync(EXAMPLE, 'utf8')).sort()).toEqual([...SETTINGS].sort());
});

it('every setting in the example carries a comment line above it', () => {
  const lines = readFileSync(EXAMPLE, 'utf8').split('\n');

  for (const name of SETTINGS) {
    const at = lines.findIndex((line) => line.startsWith(`${name}=`));
    expect(lines[at - 1], name).toMatch(/^#/);
  }
});

it('refuses a schema that names a variable the example does not, and names it', () => {
  const run = checkEnv('--config', scratchConfig([...SETTINGS, 'GARDEN_EXTRA']));

  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain('GARDEN_EXTRA');
});

it('refuses an example that names a variable the schema does not, and names it', () => {
  const directory = scratchDirectory();
  const example = join(directory, '.env.example');
  writeFileSync(example, `${readFileSync(EXAMPLE, 'utf8')}\n# stray\nGARDEN_STRAY=\n`);

  const run = checkEnv('--example', example);

  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain('GARDEN_STRAY');
});

it('is part of the lint gate rather than a script nothing calls', () => {
  const scripts = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')).scripts;

  expect(scripts.lint).toContain('scripts/check-env.mjs');
});

it('readme_names_every_setting', () => {
  const readme = readFileSync(README, 'utf8');
  const names = schemaNames();

  expect(names.length).toBe(SETTINGS.length);
  for (const name of names) expect(readme, name).toContain(name);
});
