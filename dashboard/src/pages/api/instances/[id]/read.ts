import type { APIRoute } from 'astro';
import { GARDEN_DATA_DIR } from 'astro:env/server';

import { createReadRoute } from '../../../../lib/read-route';
import { SECRET_KEY } from '../../../../lib/secret-key';

export const prerender = false;

const route = createReadRoute({ dataDir: GARDEN_DATA_DIR, key: SECRET_KEY });

export const GET: APIRoute = (ctx) => route(ctx);
