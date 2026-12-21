/**
 * G-1 as a lint rule: islands, stores and components never load the instance client and never
 * call `fetch`. Fixtures are linted at virtual paths, so nothing is written into `src/`.
 */
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const RESTRICTED = ['src/islands/Probe.tsx', 'src/stores/probe.ts', 'src/components/probe.ts'];

const eslint = new ESLint({ cwd: ROOT });

const FETCH = 'export const load = () => fetch("/api/health");\n';
const RELATIVE_CLIENT =
  'import { readInstance } from "../instances/client";\nexport const use = readInstance;\n';
const PACKAGE_CLIENT =
  'import { readInstance } from "src/instances/client";\nexport const use = readInstance;\n';
const DYNAMIC_CLIENT = 'export const load = () => import("../instances/client");\n';
const DYNAMIC_SERVER_ENV = 'export const load = () => import("astro:env/server");\n';
const PROPERTY_FETCH = [
  'export const a = () => window.fetch("/x");\n',
  'export const b = () => globalThis.fetch("/x");\n',
  'export const c = () => self.fetch("/x");\n',
];
const PLAIN_JS = ['src/islands/probe.js', 'src/islands/Probe.jsx', 'src/stores/probe.mjs'];

async function lint(source: string, filePath: string): Promise<ESLint.LintResult> {
  const [result] = await eslint.lintText(source, { filePath: `${ROOT}${filePath}` });
  return result!;
}

function errors(result: ESLint.LintResult): string[] {
  return result.messages
    .filter((message) => message.severity === 2)
    .map((message) => message.ruleId ?? 'fatal');
}

describe.each(RESTRICTED)('%s', (filePath) => {
  it('may not call fetch', async () => {
    expect(errors(await lint(FETCH, filePath))).toContain('no-restricted-globals');
  });

  it('may not import the instance client by a relative path', async () => {
    expect(errors(await lint(RELATIVE_CLIENT, filePath))).toContain('no-restricted-imports');
  });

  it('may not import the instance client by a package-relative path', async () => {
    expect(errors(await lint(PACKAGE_CLIENT, filePath))).toContain('no-restricted-imports');
  });
});

describe.each(RESTRICTED)('%s, by the routes the two rules above do not see', (filePath) => {
  it.each([DYNAMIC_CLIENT, DYNAMIC_SERVER_ENV])(
    'may not import() a server module',
    async (source) => {
      expect(errors(await lint(source, filePath))).toContain('no-restricted-syntax');
    },
  );

  it.each(PROPERTY_FETCH)('may not call fetch through a global object', async (source) => {
    expect(errors(await lint(source, filePath))).toContain('no-restricted-properties');
  });
});

describe.each(PLAIN_JS)('%s', (filePath) => {
  it('is linted under the same boundary', async () => {
    expect(errors(await lint(RELATIVE_CLIENT, filePath))).toContain('no-restricted-imports');
    expect(errors(await lint(FETCH, filePath))).toContain('no-restricted-globals');
  });
});

describe('src/lib/probe.ts', () => {
  it.each([FETCH, RELATIVE_CLIENT, PACKAGE_CLIENT, DYNAMIC_CLIENT, ...PROPERTY_FETCH])(
    'is free of the boundary rules',
    async (source) => {
      const rules = errors(await lint(source, 'src/lib/probe.ts'));

      expect(rules).not.toContain('no-restricted-globals');
      expect(rules).not.toContain('no-restricted-imports');
      expect(rules).not.toContain('no-restricted-syntax');
      expect(rules).not.toContain('no-restricted-properties');
    },
  );
});
