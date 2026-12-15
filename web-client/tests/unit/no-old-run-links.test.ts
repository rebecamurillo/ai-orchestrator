/**
 * No page links to a beta.7 run address any more (orchestrator-ui-rebuild story 2-7, AC7;
 * ARCHITECTURE.md UI-4): only `/workflows/new`, the two redirect pages and their mapping module
 * name the old address.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../../src');
const SKIPPED = ['api/schema.d.ts', 'pages/workflows/', 'lib/run/old-address.ts'];
const OLD = /\/workflows\/(?!new\b)/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx|astro)$/.test(name) ? [path] : [];
  });
}

describe('links to the run page', () => {
  it('never point at /workflows/{id}', () => {
    const hits: string[] = [];
    for (const path of files(SRC)) {
      const rel = relative(SRC, path).split('\\').join('/');
      if (SKIPPED.some((skip) => rel.startsWith(skip))) continue;
      readFileSync(path, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (OLD.test(line)) hits.push(`src/${rel}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
