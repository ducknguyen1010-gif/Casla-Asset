import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { ApiError, sessionInvalid } from '../lib/http';
import type { AccessClaims, AppEnv } from '../types';
import { verifyAccessToken } from './tokens';

async function authenticate(c: Context<AppEnv>): Promise<AccessClaims> {
  const header = c.req.header('Authorization') ?? '';
  const token = /^Bearer (.+)$/i.exec(header)?.[1];
  if (!token) throw new ApiError(401, 'unauthorized', 'An access token is required.');
  const result = await verifyAccessToken(c.get('cfg'), token);
  if (result.ok) return result.claims;
  if (result.reason === 'expired') {
    throw new ApiError(401, 'token_expired', 'The access token has expired. Refresh it and retry.');
  }
  throw new ApiError(401, 'unauthorized', 'The access token is not valid.');
}

const passwordChangeRequired = () =>
  new ApiError(403, 'password_change_required', 'Change the temporary password before using this API.');

export function requireAuth(options: { allowPasswordChange?: boolean } = {}) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const claims = await authenticate(c);
    if (claims.pcr && !options.allowPasswordChange) throw passwordChangeRequired();
    c.set('auth', claims);
    await next();
  });
}

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const claims = await authenticate(c);
  const db = c.get('db');
  const [user, session] = await Promise.all([
    db.findUserById(claims.sub),
    db.findSessionById(claims.sid),
  ]);
  if (
    !user ||
    user.deleted_at !== null ||
    user.disabled_at !== null ||
    !session ||
    session.user_id !== user.id ||
    session.revoked_at !== null ||
    session.expires_at <= Date.now()
  ) {
    throw sessionInvalid();
  }
  if (user.role !== 'admin') throw new ApiError(403, 'forbidden', 'Administrator role required.');
  if (user.must_change_password) throw passwordChangeRequired();

  c.set('auth', { ...claims, role: 'admin', pcr: false });
  await next();
});
