import { createHmac, randomBytes } from 'node:crypto';
import { env } from '../env.ts';

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOGIN_ID_LENGTH = 16;
const LOGIN_ID_PATTERN = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16}$/;

/** Generates 80 random bits using characters that avoid the usual O/0 and I/1 confusion. */
export function generateLoginId(): string {
  const raw = [...randomBytes(LOGIN_ID_LENGTH)].map((byte) => ALPHABET[byte & 31]).join('');
  return raw.match(/.{4}/g)!.join('-');
}

export function normalizeLoginId(input: string): string | null {
  const normalized = input.trim().replaceAll('-', '').toUpperCase();
  return LOGIN_ID_PATTERN.test(normalized) ? normalized : null;
}

/** Stores a keyed verifier instead of the login ID itself. */
export function hashLoginId(input: string): string {
  const normalized = normalizeLoginId(input);
  if (!normalized) throw new Error('invalid login ID');
  return createHmac('sha256', env.BETTER_AUTH_SECRET).update(normalized).digest('hex');
}
