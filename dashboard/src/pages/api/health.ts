import type { APIRoute } from 'astro';

import pkg from '../../../package.json';

export const prerender = false;

export const GET: APIRoute = () => Response.json({ status: 'ok', version: pkg.version });
