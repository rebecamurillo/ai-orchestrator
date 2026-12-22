/**
 * The values the Garden Playwright suite runs against, shared by `playwright.config.ts`, the
 * stub instance server and the specs.
 *
 * Ports come from the environment and default outside 4321, 4322, 4340, 4396, 4398, 8000 and
 * 8010 (ARCHITECTURE.md § 7; hard rule 9: a port conflict is resolved by binding another port).
 *
 * Every token here is a placeholder, never a credential. They are deliberately unmistakable so
 * a spec can search a page, a response or the stub's request log for them.
 */
export const GARDEN_E2E_PORT = Number(process.env.GARDEN_E2E_PORT ?? 4391);
export const GARDEN_E2E_STUB_PORT = Number(process.env.GARDEN_E2E_STUB_PORT ?? 4392);

export const GARDEN_URL = `http://127.0.0.1:${GARDEN_E2E_PORT}`;
export const STUB_URL = `http://127.0.0.1:${GARDEN_E2E_STUB_PORT}`;

export const GARDEN_TOKEN = 'e2e-garden-login-token';
export const GARDEN_SESSION_SECRET = 'e2e-garden-session-secret';
// 32 bytes, base64: the registry refuses any other length at start-up
export const GARDEN_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');
// short, so the "down after two missed reads" spec finishes in seconds
export const GARDEN_POLL_SECONDS = 1;

/** The read-only token the stub's instances accept: `/api/v1/ping` answers it 403. */
export const READ_TOKEN = 'e2e-instance-read-token-never-shown';
/** A token the stub treats as the instance's writing token: `/api/v1/ping` answers it 200. */
export const WRITE_TOKEN = 'e2e-instance-write-token-never-saved';

/** One stub instance per scenario, each under its own path prefix of the stub server. */
export const instanceUrl = (scenario: string) => `${STUB_URL}/i/${scenario}`;
