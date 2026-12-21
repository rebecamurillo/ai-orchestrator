/**
 * Prove that the `astro:env` schema and `.env.example` name the same variables (G-6, AD-20).
 *
 * `pnpm lint` runs this, so a setting added to one file and not the other fails the gate by
 * name instead of surfacing as an operator who cannot find it.
 *
 * Usage: `node scripts/check-env.mjs [--config PATH] [--example PATH]`. The flags default to
 * this package's files and exist so `tests/unit/check-env.test.ts` can prove the gate fires.
 */
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const argv = process.argv.slice(2);

function flag(name, fallback) {
  const at = argv.indexOf(name);
  if (at === -1) return fallback;
  const value = argv[at + 1];
  if (value === undefined) {
    process.stderr.write(`${name}: expects a path\n`);
    process.exit(1);
  }
  return resolve(value);
}

const CONFIG = flag('--config', resolve(PACKAGE_ROOT, 'astro.config.mjs'));
const EXAMPLE = flag('--example', resolve(PACKAGE_ROOT, '.env.example'));

const config = (await import(pathToFileURL(CONFIG).href)).default;
const schema = new Set(Object.keys(config?.env?.schema ?? {}));
const example = new Set(
  [...readFileSync(EXAMPLE, 'utf8').matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]),
);

const configLabel = relative(PACKAGE_ROOT, CONFIG) || CONFIG;
const exampleLabel = relative(PACKAGE_ROOT, EXAMPLE) || EXAMPLE;
const missingFromExample = [...schema].filter((name) => !example.has(name)).sort();
const missingFromSchema = [...example].filter((name) => !schema.has(name)).sort();

for (const name of missingFromExample) {
  process.stderr.write(`${name}: declared in ${configLabel} but missing from ${exampleLabel}\n`);
}
for (const name of missingFromSchema) {
  process.stderr.write(`${name}: listed in ${exampleLabel} but not declared in ${configLabel}\n`);
}
if (missingFromExample.length + missingFromSchema.length > 0) process.exit(1);

process.stdout.write(`check-env: ${schema.size} variables, the same in both files\n`);
