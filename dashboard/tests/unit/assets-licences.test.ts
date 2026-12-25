/**
 * Map assets (story 3.2, AC6): every file under `public/models/` is listed in its
 * `LICENSES.md` with an https source and "CC0", the folder stays within 5 MB, and the root
 * `NOTICE` names the folder once any asset ships.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

const MODELS = fileURLToPath(new URL('../../public/models/', import.meta.url));
const NOTICE = fileURLToPath(new URL('../../../NOTICE', import.meta.url));
const MAX_BYTES = 5 * 1024 * 1024;

function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function assets(dir: string): string[] {
  return walk(dir)
    .map((path) => relative(dir, path).split('\\').join('/'))
    .filter((name) => name !== 'LICENSES.md')
    .sort();
}

/** The offending entries: unlisted files, and a missing NOTICE line when any asset ships. */
function checkModels(dir: string, licencesText: string, noticeText: string): string[] {
  const lines = licencesText.split('\n');
  const files = assets(dir);
  const offending = files.filter(
    (name) =>
      !lines.some(
        (line) => line.includes(name) && /https:\/\/\S+/.test(line) && line.includes('CC0'),
      ),
  );
  if (files.length > 0 && !noticeText.includes('dashboard/public/models')) {
    offending.push('NOTICE');
  }
  return offending;
}

it('lists every shipped model with its source and licence', () => {
  const licences = readFileSync(join(MODELS, 'LICENSES.md'), 'utf8');
  const notice = readFileSync(NOTICE, 'utf8');
  const total = walk(MODELS).reduce((sum, path) => sum + statSync(path).size, 0);

  expect(checkModels(MODELS, licences, notice)).toEqual([]);
  expect(total).toBeLessThanOrEqual(MAX_BYTES);
});

it('reports an unlisted file and a missing NOTICE line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'garden-models-'));
  try {
    writeFileSync(join(dir, 'LICENSES.md'), '- house.glb — https://kenney.nl/assets/x — CC0\n');
    writeFileSync(join(dir, 'house.glb'), 'glb');
    writeFileSync(join(dir, 'lamp.glb'), 'glb');
    writeFileSync(join(dir, 'tree.glb'), 'glb');
    const licences = [
      '- house.glb — https://kenney.nl/assets/x — CC0',
      '- tree.glb — http://example.test/tree — CC0',
    ].join('\n');

    expect(checkModels(dir, licences, 'Copyright')).toEqual(['lamp.glb', 'tree.glb', 'NOTICE']);
    expect(checkModels(dir, licences, 'Map pieces in dashboard/public/models')).toEqual([
      'lamp.glb',
      'tree.glb',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
