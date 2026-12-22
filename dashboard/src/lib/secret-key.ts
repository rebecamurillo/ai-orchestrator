/**
 * `GARDEN_SECRET_KEY`, checked when the module loads (G-6, § 14 A-13): a key that does not
 * decode to 32 bytes refuses start-up.
 */
import { GARDEN_SECRET_KEY } from 'astro:env/server';

export function decodeSecretKey(value: string): Buffer {
  const key = Buffer.from(value, 'base64');
  // the value is not echoed: an error message is a log line
  if (key.length !== 32) throw new Error('GARDEN_SECRET_KEY must be 32 bytes, base64-encoded');
  return key;
}

export const SECRET_KEY = decodeSecretKey(GARDEN_SECRET_KEY);
