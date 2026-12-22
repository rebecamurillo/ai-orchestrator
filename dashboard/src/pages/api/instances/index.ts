import type { APIRoute } from 'astro';
import { GARDEN_DATA_DIR } from 'astro:env/server';

import { createRegistryRoutes } from '../../../lib/registry-routes';
import { SECRET_KEY } from '../../../lib/secret-key';

export const prerender = false;

const routes = createRegistryRoutes({ dataDir: GARDEN_DATA_DIR, key: SECRET_KEY });

export const GET: APIRoute = (ctx) => routes.list(ctx);

export const POST: APIRoute = (ctx) => routes.create(ctx);
