/**
 * The registry routes (G-5 Registration, G-6, § 14 A-6): `GET|POST /api/instances`,
 * `PUT|DELETE /api/instances/{id}`. A token is saved only after a `connected` read and, for a
 * new token, a ping answered 403 (a read token). No answer carries a token, sealed or plain,
 * and nothing here logs.
 */
import { type InstanceClient, type ProbeResult, instanceClient } from '../instances/client';
import { open, seal } from './crypto';
import type { ReadResult } from './read-result';
import {
  type RegistryEntry,
  RegistryUnreadable,
  nameTaken,
  readRegistry,
  validateFields,
  withRegistry,
} from './registry';
import { normalizeUrl } from './url';
import { uuidv7 } from './uuid';

export type RouteContext = { request: Request; params: Record<string, string | undefined> };

type Handler = (ctx: RouteContext) => Promise<Response>;

type Refusal = { field: string; message: string };

const NAME_TAKEN: Refusal = { field: 'name', message: 'An instance with this name exists.' };
const NOT_FOUND = { title: 'instance not found' };
const ADDRESS_CHANGED: Refusal = {
  field: 'token',
  message: 'Paste the read-only token again: the API address changed.',
};

/** `saved` is normalized again: the file may have been edited by hand. */
function sameAddress(saved: string, normalized: string): boolean {
  const url = normalizeUrl(saved);
  return (url.ok ? url.url : saved) === normalized;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function publicEntry({ id, name, api_url, web_url }: RegistryEntry) {
  return { id, name, api_url, web_url, has_token: true };
}

function guarded(handler: Handler): Handler {
  return async (ctx) => {
    try {
      return await handler(ctx);
    } catch (error) {
      if (error instanceof RegistryUnreadable) {
        return json(500, { title: 'registry unreadable', detail: error.message });
      }
      throw error;
    }
  };
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

const BAD_BODY = () => json(400, { field: 'body', message: 'Send a JSON object.' });

function refusalOf(read: ReadResult, probe: ProbeResult | null): Refusal | null {
  switch (read.outcome) {
    case 'not_answering':
      return { field: 'api_url', message: 'No answer from this address.' };
    case 'token_refused':
      return { field: 'token', message: 'The instance refused this token.' };
    case 'too_old':
      return {
        field: 'api_url',
        message: `This instance runs ${read.version}, too old for Garden. Upgrade it to connect.`,
      };
  }
  if (probe === null) return null;
  if ('status' in probe && probe.status === 200) {
    return {
      field: 'token',
      message: 'This token can change the instance. Use its read-only token.',
    };
  }
  if (!('status' in probe) || probe.status !== 403) {
    return { field: 'token', message: 'Garden could not confirm this token is read-only.' };
  }
  return null;
}

export function createRegistryRoutes({
  dataDir,
  key,
  client = instanceClient,
}: {
  dataDir: string;
  key: Buffer;
  client?: InstanceClient;
}): { list: Handler; create: Handler; update: Handler; remove: Handler } {
  async function check(api_url: string, token: string, withProbe: boolean) {
    const [read, probe] = await Promise.all([
      client.readInstance('', api_url, token),
      withProbe ? client.probe(api_url, token) : Promise.resolve(null),
    ]);
    const refusal = refusalOf(read, probe);
    return {
      read,
      refused: refusal && json(422, { ...refusal, read: { ...read, instance_id: '' } }),
    };
  }

  const list: Handler = async () => json(200, (await readRegistry(dataDir)).map(publicEntry));

  const create: Handler = async ({ request }) => {
    const body = await readBody(request);
    if (body === null) return BAD_BODY();
    const fields = validateFields({
      name: text(body.name),
      api_url: text(body.api_url),
      web_url: text(body.web_url),
    });
    if (!fields.ok) return json(422, { field: fields.field, message: fields.message });
    const token = (text(body.token) ?? '').trim();
    if (token === '') return json(422, { field: 'token', message: 'Paste the read-only token.' });
    if (nameTaken(await readRegistry(dataDir), fields.value.name)) return json(422, NAME_TAKEN);

    const { read, refused } = await check(fields.value.api_url, token, true);
    if (refused) return refused;

    const saved = await withRegistry(dataDir, (entries) => {
      // checked again on the file as it is now: a save of the same name may have landed meanwhile
      if (nameTaken(entries, fields.value.name)) return { result: null };
      const entry = { id: uuidv7(), ...fields.value, token_enc: seal(token, key) };
      return { write: [...entries, entry], result: entry };
    });
    if (saved === null) return json(422, NAME_TAKEN);
    return json(201, { instance: publicEntry(saved), read: { ...read, instance_id: saved.id } });
  };

  const update: Handler = async ({ request, params }) => {
    const id = params.id ?? '';
    const body = await readBody(request);
    if (body === null) return BAD_BODY();
    const fields = validateFields({
      name: text(body.name),
      api_url: text(body.api_url),
      web_url: text(body.web_url),
    });
    if (!fields.ok) return json(422, { field: fields.field, message: fields.message });

    const entries = await readRegistry(dataDir);
    const entry = entries.find((candidate) => candidate.id === id);
    if (entry === undefined) return json(404, NOT_FOUND);
    if (nameTaken(entries, fields.value.name, id)) return json(422, NAME_TAKEN);

    const token = (text(body.token) ?? '').trim();
    let readToken = token;
    if (token === '') {
      if (!sameAddress(entry.api_url, fields.value.api_url)) return json(422, ADDRESS_CHANGED);
      try {
        readToken = open(entry.token_enc, key);
      } catch {
        return json(422, {
          field: 'token',
          message: 'Garden cannot decrypt the token saved for this instance. Paste it again.',
        });
      }
    }

    const { read, refused } = await check(fields.value.api_url, readToken, token !== '');
    if (refused) return refused;

    const outcome = await withRegistry<RegistryEntry | 'gone' | 'taken' | 'moved'>(
      dataDir,
      (current) => {
        const at = current.findIndex((candidate) => candidate.id === id);
        if (at === -1) return { result: 'gone' };
        if (nameTaken(current, fields.value.name, id)) return { result: 'taken' };
        // a concurrent edit may have moved the entry meanwhile: its saved token was checked against
        // another address and must not be paired with this one
        if (token === '' && !sameAddress(current[at]!.api_url, fields.value.api_url)) {
          return { result: 'moved' };
        }
        const updated: RegistryEntry = {
          id,
          ...fields.value,
          token_enc: token === '' ? current[at]!.token_enc : seal(token, key),
        };
        const write = current.slice();
        write[at] = updated;
        return { write, result: updated };
      },
    );
    if (outcome === 'gone') return json(404, NOT_FOUND);
    if (outcome === 'taken') return json(422, NAME_TAKEN);
    if (outcome === 'moved') return json(422, ADDRESS_CHANGED);
    return json(200, { instance: publicEntry(outcome), read: { ...read, instance_id: id } });
  };

  const remove: Handler = async ({ params }) => {
    const id = params.id ?? '';
    const removed = await withRegistry(dataDir, (entries) => {
      const kept = entries.filter((entry) => entry.id !== id);
      return kept.length === entries.length ? { result: false } : { write: kept, result: true };
    });
    if (!removed) return json(404, NOT_FOUND);
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  };

  return {
    list: guarded(list),
    create: guarded(create),
    update: guarded(update),
    remove: guarded(remove),
  };
}
