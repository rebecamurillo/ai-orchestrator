/**
 * The G-1 import pattern blocks `src/instances/**` and nothing else: an island reads the
 * instances store (`src/stores/instances.ts`), which shares only the word. Linted at virtual
 * paths, as in `eslint-boundary.test.ts`.
 */
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ISLAND = 'src/islands/Probe.tsx';

const eslint = new ESLint({ cwd: ROOT });

function importing(specifier: string): string {
  return `import { use } from "${specifier}";\nexport const probe = use;\n`;
}

async function rules(source: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, { filePath: `${ROOT}${ISLAND}` });
  return result!.messages
    .filter((message) => message.severity === 2)
    .map((message) => message.ruleId ?? 'fatal');
}

describe(ISLAND, () => {
  it('may import the instances store', async () => {
    expect(await rules(importing('../stores/instances'))).not.toContain('no-restricted-imports');
  });

  it.each(['../instances/client', 'src/instances/client', '../stores/../instances/client'])(
    'may still not import the instance client as %s',
    async (specifier) => {
      expect(await rules(importing(specifier))).toContain('no-restricted-imports');
    },
  );
});
