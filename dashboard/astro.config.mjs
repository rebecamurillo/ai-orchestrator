// @ts-check
import node from '@astrojs/node';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, envField } from 'astro/config';

const secret = () => envField.string({ context: 'server', access: 'secret', min: 1 });

// G-6: configuration is the environment, through `astro:env` only. Every value is
// `access: 'secret'` because Astro inlines a `public` one at build time, and the image is
// built before any of them is known (Operator ruling 2026-12-22 for the poll interval and the
// public origin). A value the browser needs reaches it as a prop from the server.
export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  integrations: [react()],
  // a config file cannot read `astro:env`; `astro dev` and `astro preview` bind loopback only
  server: { host: '127.0.0.1', port: Number(process.env.GARDEN_PORT ?? 4380) },
  security: {
    checkOrigin: true,
    // Behind a TLS-terminating proxy the socket is plain HTTP, so without this Astro builds
    // `http://<host>` and its origin check refuses the browser's `Origin: https://<host>`
    // (issue #81; epic 2 retro F1, Operator ruling 2026-12-22). The image is built before any
    // host is known, so no real hostname can be listed here: this pattern makes Astro take the
    // scheme from `X-Forwarded-Proto` (https only) while trusting no `X-Forwarded-Host` and so
    // no `X-Forwarded-For` either — the origin is still the browser's own `Host` header, which
    // a cross-site page cannot set. The hostname is upper case on purpose: WHATWG URL parsing
    // lower-cases every hostname, so it can never equal one and the pattern matches no host.
    // `checkOrigin` stays on.
    allowedDomains: [{ protocol: 'https', hostname: 'NO-FORWARDED-HOST' }],
  },
  vite: { plugins: [tailwindcss()] },
  env: {
    validateSecrets: true,
    schema: {
      GARDEN_TOKEN: secret(),
      GARDEN_SESSION_SECRET: secret(),
      GARDEN_SECRET_KEY: secret(),
      GARDEN_DATA_DIR: envField.string({ context: 'server', access: 'secret', default: './data' }),
      GARDEN_PORT: envField.number({
        context: 'server',
        access: 'secret',
        default: 4380,
        int: true,
      }),
      GARDEN_POLL_SECONDS: envField.number({
        context: 'server',
        access: 'secret',
        default: 30,
        int: true,
        gt: 0,
      }),
      GARDEN_PUBLIC_ORIGIN: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
    },
  },
});
