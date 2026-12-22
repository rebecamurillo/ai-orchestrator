/**
 * The read route (G-5, § 14 A-7): `GET /api/instances/{id}/read`, one stateless read of one
 * registered instance. It writes nothing and keeps nothing between calls; its one log line
 * carries the id, the outcome and the version, never a token, sealed or plain, or a body.
 */
import { type InstanceClient, instanceClient } from '../instances/client';
import { open } from './crypto';
import type { ReadResult } from './read-result';
import { RegistryUnreadable, readRegistry } from './registry';
import type { RouteContext } from './registry-routes';

type Handler = (ctx: RouteContext) => Promise<Response>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export function createReadRoute({
  dataDir,
  key,
  client = instanceClient,
  log = (line) => console.debug(line),
  now = () => new Date(),
}: {
  dataDir: string;
  key: Buffer;
  client?: InstanceClient;
  log?: (line: string) => void;
  now?: () => Date;
}): Handler {
  return async ({ params }) => {
    const id = params.id ?? '';
    let entries;
    try {
      entries = await readRegistry(dataDir);
    } catch (error) {
      if (error instanceof RegistryUnreadable) {
        return json(500, { title: 'registry unreadable', detail: error.message });
      }
      throw error;
    }
    const entry = entries.find((candidate) => candidate.id === id);
    if (entry === undefined) return json(404, { title: 'instance not found' });

    let token: string | null;
    try {
      token = open(entry.token_enc, key);
    } catch {
      token = null;
    }
    const result: ReadResult =
      token === null
        ? {
            instance_id: id,
            outcome: 'token_refused',
            version: null,
            overview: null,
            checked_at: now().toISOString(),
            failure: { call: 'garden', kind: 'unreadable', status: null },
          }
        : await client.readInstance(id, entry.api_url, token);
    // the version is the instance's own text: a newline in it would forge a log line
    const version = result.version?.replace(/[^\x20-\x7e]/g, '?') ?? '-';
    log(`garden read instance=${id} outcome=${result.outcome} version=${version}`);
    return json(200, result);
  };
}
