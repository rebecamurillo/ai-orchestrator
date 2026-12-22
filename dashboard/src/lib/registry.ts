/**
 * The registry, `{GARDEN_DATA_DIR}/instances.json` (G-6, § 14 A-9): Garden's only stored data.
 * Read on every call; an unreadable file is never overwritten; every read-modify-write runs
 * through the one in-process queue below (Garden is one Node process, G-7).
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { normalizeUrl } from './url';

export type RegistryEntry = {
  id: string;
  name: string;
  api_url: string;
  web_url: string;
  token_enc: string;
};

export type InstanceFields = { name: string; api_url: string; web_url: string };

export type FieldError = { ok: false; field: string; message: string };

const FIELDS = ['id', 'name', 'api_url', 'web_url', 'token_enc'] as const;

export class RegistryUnreadable extends Error {
  constructor(readonly path: string) {
    // the content is never quoted: it holds sealed tokens
    super(
      `${path} is not a readable registry. Fix or remove it by hand; Garden writes nothing until then.`,
    );
    this.name = 'RegistryUnreadable';
  }
}

export function registryPath(dataDir: string): string {
  return join(dataDir, 'instances.json');
}

function isEntry(value: unknown): value is RegistryEntry {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return FIELDS.every((field) => typeof record[field] === 'string');
}

export async function readRegistry(dataDir: string): Promise<RegistryEntry[]> {
  const path = registryPath(dataDir);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new RegistryUnreadable(path);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RegistryUnreadable(path);
  }
  if (!Array.isArray(parsed) || !parsed.every(isEntry)) throw new RegistryUnreadable(path);
  return parsed.map(({ id, name, api_url, web_url, token_enc }) => ({
    id,
    name,
    api_url,
    web_url,
    token_enc,
  }));
}

export function validateFields(input: {
  name?: string;
  api_url?: string;
  web_url?: string;
}): { ok: true; value: InstanceFields } | FieldError {
  const name = (input.name ?? '').trim();
  const length = [...name].length;
  if (length < 1 || length > 60) {
    return { ok: false, field: 'name', message: 'Use 1 to 60 characters.' };
  }
  const api = normalizeUrl(input.api_url ?? '');
  if (!api.ok) return { ok: false, field: 'api_url', message: api.message };
  const web = normalizeUrl(input.web_url ?? '');
  if (!web.ok) return { ok: false, field: 'web_url', message: web.message };
  return { ok: true, value: { name, api_url: api.url, web_url: web.url } };
}

export function nameTaken(entries: RegistryEntry[], name: string, exceptId?: string): boolean {
  const wanted = name.toLowerCase();
  return entries.some((entry) => entry.id !== exceptId && entry.name.toLowerCase() === wanted);
}

async function writeRegistry(dataDir: string, entries: RegistryEntry[]): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  const temp = join(dataDir, `instances.json.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, `${JSON.stringify(entries, null, 2)}\n`, { mode: 0o600 });
    await rename(temp, registryPath(dataDir));
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs `change` on the registry as it is now, after every earlier change, and writes `write`
 * when given. An unreadable file throws before `change` runs, so nothing is written.
 */
export function withRegistry<T>(
  dataDir: string,
  change: (entries: RegistryEntry[]) => { write?: RegistryEntry[]; result: T },
): Promise<T> {
  const task = queue.then(async () => {
    const { write, result } = change(await readRegistry(dataDir));
    if (write !== undefined) await writeRegistry(dataDir, write);
    return result;
  });
  // the chain continues after a rejected task; the caller still sees the rejection
  queue = task.catch(() => undefined);
  return task;
}
