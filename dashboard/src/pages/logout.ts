import type { APIRoute } from 'astro';

import { logoutResponse } from '../lib/login';

export const prerender = false;

// POST only: a link or a prefetch must not log out
export const POST: APIRoute = ({ request }) => logoutResponse(request);
