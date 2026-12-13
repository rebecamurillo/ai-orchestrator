/**
 * No component holds a colour literal (UI-2): every colour is a `tokens.css` variable, so a
 * value-set swap reaches every pixel. This walks the real `src/components`, `src/islands` and
 * `src/styles` trees, every source kind, not only the stylesheets `stylesheets.test.ts` reads.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const ROOTS = ['components', 'islands', 'styles'];
const EXTENSIONS = ['.css', '.astro', '.ts', '.tsx'];
const HEX = /#[0-9a-fA-F]{3,8}\b/;

type SourceFile = { path: string; source: string };

function colourLiteralOffenders(files: SourceFile[]): string[] {
  return files
    .filter((file) => file.path !== 'src/styles/tokens.css' && HEX.test(file.source))
    .map((file) => file.path);
}

function sourcesUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourcesUnder(path);
    return EXTENSIONS.some((extension) => entry.name.endsWith(extension)) ? [path] : [];
  });
}

function realTree(): SourceFile[] {
  return ROOTS.flatMap((root) => sourcesUnder(join(SRC, root))).map((path) => ({
    path: `src/${path.slice(SRC.length)}`,
    source: readFileSync(path, 'utf8'),
  }));
}

describe('colourLiteralOffenders', () => {
  it('reports a component holding a hex literal', () => {
    expect(
      colourLiteralOffenders([{ path: 'src/components/X.astro', source: 'a { color: #123456; }' }]),
    ).toEqual(['src/components/X.astro']);
  });

  it('does not report tokens.css, where every colour is decided', () => {
    expect(
      colourLiteralOffenders([{ path: 'src/styles/tokens.css', source: '--color-bg: #0b0d0e;' }]),
    ).toEqual([]);
  });

  it('does not report a file reading a token', () => {
    expect(
      colourLiteralOffenders([
        { path: 'src/islands/Y.tsx', source: "const style = 'var(--color-text)';" },
      ]),
    ).toEqual([]);
  });
});

describe('the real source tree', () => {
  const files = realTree();

  it('holds no hex colour outside tokens.css', () => {
    expect(colourLiteralOffenders(files)).toEqual([]);
  });

  it('was walked: tokens.css, more than ten .tsx and more than ten .css files were read', () => {
    const paths = files.map((file) => file.path);

    expect(paths).toContain('src/styles/tokens.css');
    expect(paths.filter((path) => path.endsWith('.tsx')).length).toBeGreaterThan(10);
    expect(paths.filter((path) => path.endsWith('.css')).length).toBeGreaterThan(10);
  });
});
