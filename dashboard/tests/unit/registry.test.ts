/**
 * The registry file (story 2.3 AC3, AC8, AC11, AC12; G-6, § 14 A-9): tokens sealed, writes
 * atomic and queued, an unreadable file never overwritten.
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { InstanceClient } from '../../src/instances/client';
import { open } from '../../src/lib/crypto';
import type { ReadResult } from '../../src/lib/read-result';
import {
  RegistryUnreadable,
  nameTaken,
  readRegistry,
  registryPath,
  validateFields,
  withRegistry,
} from '../../src/lib/registry';
import { createRegistryRoutes } from '../../src/lib/registry-routes';

// the rename is the one step a test cannot make fail through the file system alone: a folder
// in its place would already fail the read
const fsControl = vi.hoisted(() => ({ failRename: false }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      if (fsControl.failRename) throw new Error('rename refused');
      return actual.rename(...args);
    },
  };
});

const KEY = Buffer.alloc(32, 7);
const TOKEN = 'unit-read-token';
const BASE = 'http://127.0.0.1:4380';

function connected(): ReadResult {
  return {
    instance_id: '',
    outcome: 'connected',
    version: '1.0.0-beta.14',
    overview: null,
    checked_at: '2026-12-22T10:00:00.000Z',
    failure: null,
  };
}

let dataDir: string;
let fake: InstanceClient & { calls: number };

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'garden-registry-'));
  fsControl.failRename = false;
  fake = {
    calls: 0,
    readInstance: vi.fn(async () => {
      fake.calls += 1;
      return connected();
    }),
    probe: vi.fn(async () => ({ status: 403 })),
  };
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

function routes(client: InstanceClient = fake) {
  return createRegistryRoutes({ dataDir, key: KEY, client });
}

function ctx(method: string, body?: unknown, id?: string) {
  const url = id === undefined ? `${BASE}/api/instances` : `${BASE}/api/instances/${id}`;
  return {
    request: new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    params: { id },
  };
}

function fields(name = 'Home lab') {
  return {
    name,
    api_url: 'http://127.0.0.1:8010/',
    web_url: 'http://127.0.0.1:4396',
    token: TOKEN,
  };
}

const file = () => registryPath(dataDir);
const bytes = () => readFile(file());

async function saved() {
  return JSON.parse(await readFile(file(), 'utf8')) as Array<Record<string, string>>;
}

describe('stores_the_token_sealed', () => {
  it('writes token_enc and never the token, and leaves no temp file', async () => {
    const response = await routes().create(ctx('POST', fields()));

    expect(response.status).toBe(201);
    const text = await readFile(file(), 'utf8');
    expect(text).not.toContain(TOKEN);
    const [entry] = await saved();
    expect(Object.keys(entry!).sort()).toEqual(['api_url', 'id', 'name', 'token_enc', 'web_url']);
    expect(entry).toMatchObject({
      name: 'Home lab',
      api_url: 'http://127.0.0.1:8010',
      web_url: 'http://127.0.0.1:4396',
    });
    expect(open(entry!.token_enc!, KEY)).toBe(TOKEN);
    expect(await readdir(dataDir)).toEqual(['instances.json']);
  });

  it('creates the data folder on the first save', async () => {
    const nested = join(dataDir, 'nested', 'data');

    const response = await createRegistryRoutes({ dataDir: nested, key: KEY, client: fake }).create(
      ctx('POST', fields()),
    );

    expect(response.status).toBe(201);
    expect(await readRegistry(nested)).toHaveLength(1);
  });

  it('removes the temp file when the write fails, and the queue goes on', async () => {
    fsControl.failRename = true;

    await expect(routes().create(ctx('POST', fields()))).rejects.toThrow('rename refused');

    expect(await readdir(dataDir)).toEqual([]);

    fsControl.failRename = false;
    expect((await routes().create(ctx('POST', fields()))).status).toBe(201);
    expect(await readdir(dataDir)).toEqual(['instances.json']);
  });
});

describe('refuses_bad_fields', () => {
  it.each(['javascript:alert(1)', 'ftp://x', 'http://user:pw@host', 'http://h/?a=1', ''])(
    'refuses api_url %j and writes nothing',
    async (api_url) => {
      const response = await routes().create(ctx('POST', { ...fields(), api_url }));

      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({
        field: 'api_url',
        message: 'Use an http or https address.',
      });
      expect(await readdir(dataDir)).toEqual([]);
      expect(fake.readInstance).not.toHaveBeenCalled();
    },
  );

  it('refuses a bad web_url', async () => {
    const response = await routes().create(ctx('POST', { ...fields(), web_url: 'ftp://x' }));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ field: 'web_url' });
  });

  it.each(['', '   ', 'x'.repeat(61)])('refuses the name %j', async (name) => {
    const response = await routes().create(ctx('POST', { ...fields(), name }));

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ field: 'name', message: 'Use 1 to 60 characters.' });
  });

  it('refuses a name already saved, in another case, and leaves the file unchanged', async () => {
    expect((await routes().create(ctx('POST', fields('Home lab')))).status).toBe(201);
    const before = await bytes();
    fake.calls = 0;

    const response = await routes().create(ctx('POST', fields('HOME LAB')));

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      field: 'name',
      message: 'An instance with this name exists.',
    });
    expect((await bytes()).equals(before)).toBe(true);
    expect(fake.calls).toBe(0);
  });

  it('refuses a missing token', async () => {
    for (const token of [undefined, '', '  ', 42]) {
      const response = await routes().create(ctx('POST', { ...fields(), token }));

      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({
        field: 'token',
        message: 'Paste the read-only token.',
      });
    }
    expect(await readdir(dataDir)).toEqual([]);
  });

  it.each(['not json', '[1]', 'null', '"text"'])('answers 400 to the body %j', async (body) => {
    const request = new Request(`${BASE}/api/instances`, { method: 'POST', body });

    const response = await routes().create({ request, params: {} });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ field: 'body', message: 'Send a JSON object.' });
  });
});

describe('unreadable_file_is_never_overwritten', () => {
  it('answers [] when there is no file', async () => {
    const response = await routes().list(ctx('GET'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
    expect(await readdir(dataDir)).toEqual([]);
  });

  const UNREADABLE = {
    'invalid JSON': '[{"id": ',
    'a JSON object': '{"instances": []}',
    'an entry missing token_enc': JSON.stringify([
      { id: 'x', name: 'n', api_url: 'http://h', web_url: 'http://h' },
    ]),
    'an entry with a numeric field': JSON.stringify([
      { id: 'x', name: 'n', api_url: 'http://h', web_url: 'http://h', token_enc: 1 },
    ]),
    'a null entry': '[null]',
  };

  it.each(Object.entries(UNREADABLE))('answers 500 to every route for %s', async (_, text) => {
    await writeFile(file(), text);
    const before = await bytes();
    const all = routes();

    for (const response of [
      await all.list(ctx('GET')),
      await all.create(ctx('POST', fields())),
      await all.update(ctx('PUT', fields(), 'x')),
      await all.update(ctx('PUT', { ...fields(), token: '' }, 'x')),
      await all.remove(ctx('DELETE', undefined, 'x')),
    ]) {
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        title: 'registry unreadable',
        detail: `${file()} is not a readable registry. Fix or remove it by hand; Garden writes nothing until then.`,
      });
    }
    expect((await bytes()).equals(before)).toBe(true);
    expect(await readdir(dataDir)).toEqual(['instances.json']);
    expect(fake.calls).toBe(0);
  });

  it('refuses inside the queue too: withRegistry writes nothing', async () => {
    await writeFile(file(), '{}');
    const change = vi.fn(() => ({ write: [], result: 1 }));

    await expect(withRegistry(dataDir, change)).rejects.toBeInstanceOf(RegistryUnreadable);

    expect(change).not.toHaveBeenCalled();
    expect(await readFile(file(), 'utf8')).toBe('{}');
  });

  it('names the file and never its content', async () => {
    await writeFile(file(), 'secret-looking-content');

    const error = await readRegistry(dataDir).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(RegistryUnreadable);
    expect((error as RegistryUnreadable).path).toBe(file());
    expect((error as Error).message).not.toContain('secret-looking-content');
  });

  it('treats a folder in place of the file as unreadable', async () => {
    const { mkdir } = await import('node:fs/promises');
    await mkdir(file());

    await expect(readRegistry(dataDir)).rejects.toBeInstanceOf(RegistryUnreadable);
  });
});

describe('concurrent_saves_both_land', () => {
  it('keeps both entries of two saves started together', async () => {
    const all = routes();

    const responses = await Promise.all([
      all.create(ctx('POST', fields('one'))),
      all.create(ctx('POST', fields('two'))),
      all.create(ctx('POST', fields('three'))),
    ]);

    expect(responses.map((response) => response.status)).toEqual([201, 201, 201]);
    expect((await saved()).map((entry) => entry.name).sort()).toEqual(['one', 'three', 'two']);
  });
});

describe('same_name_race_refuses_one', () => {
  it('lands exactly one of two same-name saves whose checks both passed', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = 0;
    const slow: InstanceClient = {
      readInstance: async () => {
        started += 1;
        await gate;
        return connected();
      },
      probe: async () => ({ status: 403 }),
    };
    const all = routes(slow);

    const pending = Promise.all([
      all.create(ctx('POST', fields('Twin'))),
      all.create(ctx('POST', fields('twin'))),
    ]);
    await vi.waitFor(() => expect(started).toBe(2));
    release();
    const responses = await pending;

    expect(responses.map((response) => response.status).sort()).toEqual([201, 422]);
    const refused = responses.find((response) => response.status === 422)!;
    expect(await refused.json()).toEqual({
      field: 'name',
      message: 'An instance with this name exists.',
    });
    expect(await saved()).toHaveLength(1);
  });
});

describe('validateFields and nameTaken', () => {
  it('trims the name and normalizes both addresses', () => {
    expect(
      validateFields({ name: '  Lab  ', api_url: 'https://h/x/', web_url: 'http://w:4396/' }),
    ).toEqual({
      ok: true,
      value: { name: 'Lab', api_url: 'https://h/x', web_url: 'http://w:4396' },
    });
  });

  it('counts 60 characters, not bytes', () => {
    const name = 'é'.repeat(60);

    expect(validateFields({ name, api_url: 'http://h', web_url: 'http://h' })).toMatchObject({
      ok: true,
    });
  });

  it('compares names without case and skips the entry being edited', () => {
    const entries = [
      { id: 'a', name: 'Lab', api_url: 'http://h', web_url: 'http://h', token_enc: 'x' },
    ];

    expect(nameTaken(entries, 'LAB')).toBe(true);
    expect(nameTaken(entries, 'lab', 'a')).toBe(false);
    expect(nameTaken(entries, 'Other')).toBe(false);
  });
});
