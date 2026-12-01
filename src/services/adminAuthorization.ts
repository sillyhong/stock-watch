import { createHash, timingSafeEqual } from 'node:crypto';

type AuthorizationResult = { ok: true } | { ok: false; status: number; message: string };

export function checkAdminAuthorization(header: string | undefined, token: string | undefined): AuthorizationResult {
  if (!token || token.length < 32) {
    return { ok: false, status: 503, message: 'Admin authorization is not configured.' };
  }
  const match = header?.match(/^Bearer ([^\s]+)$/i);
  if (!match) return { ok: false, status: 401, message: 'Unauthorized.' };
  const actual = createHash('sha256').update(match[1]).digest();
  const expected = createHash('sha256').update(token).digest();
  if (!timingSafeEqual(actual, expected)) return { ok: false, status: 401, message: 'Unauthorized.' };
  return { ok: true };
}
