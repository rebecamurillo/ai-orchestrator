import type { APIRoute } from 'astro';
import { GARDEN_DATA_DIR } from 'astro:env/server';

import { createRegistryRoutes } from '../../../lib/registry-routes';
import { SECRET_KEY } from '../../../lib/secret-key';

export const prerender = false;

const routes = createRegistryRoutes({ dataDir: GARDEN_DATA_DIR, key: SECRET_KEY });

export const PUT: APIRoute = (ctx) => routes.update(ctx);

export const DELETE: APIRoute = (ctx) => routes.remove(ctx);
