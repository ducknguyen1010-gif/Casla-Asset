import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware';
import { signAccessToken } from '../auth/tokens';
import type { AppConfig } from '../lib/config';
import { ApiError, invalidCredentials, readJson, sessionInvalid } from '../lib/http';
import { hashPassword, randomToken, verifyPassword } from '../lib/password';
import { identifierSchema, passwordSchema } from '../lib/validation';
import { type AppEnv, type ClientType, type UserRow, toUserDto } from '../types';

const auth = new Hono<AppEnv>();

function refreshTtlMs(cfg: AppConfig, clientType: ClientType): number {
  return (clientType === 'mobile' ? cfg.refreshTtlMobileSeconds : cfg.refreshTtlAdminSeconds) * 1000;
}

async function tokenResponse(
  c: Context<AppEnv>,
  user: UserRow,
  sessionId: string,
  refreshToken: string | null,
) {
  const cfg = c.get('cfg');
  const accessToken = await signAccessToken(cfg, {
    sub: user.id,
    sid: sessionId,
    role: user.role,
    pcr: user.must_change_password,
  });
  return c.json({
    access_token: accessToken,
    expires_in: cfg.accessTtlSeconds,
    ...(refreshToken ? { refresh_token: refreshToken } : {}),
    user: toUserDto(user),
  });
}

// --- POST /auth/login ------------------------------------------------------------------

const loginSchema = z.object({
  identifier: identifierSchema,
  password: z.string().min(1).max(128),
  client_type: z.enum(['mobile', 'admin_web', 'web']).default('mobile'),
  device_name: z.string().trim().min(1).max(100).default('unknown'),
});

auth.post('/login', async (c) => {
  const body = await readJson(c, loginSchema);
  const db = c.get('db');
  const cfg = c.get('cfg');
  const now = Date.now();

  const user = await db.findUserByIdentifier(body.identifier);
  if (!user || user.disabled_at !== null || user.deleted_at !== null) {
    throw invalidCredentials();
  }
  if (!verifyPassword(body.password, user.password_hash)) {
    await db.writeAudit({
      actorUserId: null,
      action: 'auth.login_failed',
      targetType: 'user',
      targetId: user.id,
      detail: { identifier: user.identifier, client_type: body.client_type, device_name: body.device_name, reason: 'wrong_password' },
      now,
    });
    throw invalidCredentials();
  }
  if (body.client_type === 'admin_web' && user.role !== 'admin') {
    throw new ApiError(403, 'admin_only', 'Only administrators can sign in to the admin web.');
  }

  const refreshToken = randomToken();
  const session = await db.createSession({
    user_id: user.id,
    client_type: body.client_type,
    device_name: body.device_name,
    refresh_token: refreshToken,
    now,
    expires_at: now + refreshTtlMs(cfg, body.client_type),
  });

  await db.writeAudit({
    actorUserId: user.id,
    action: 'auth.login',
    targetType: 'session',
    targetId: session.id,
    detail: { identifier: user.identifier, client_type: body.client_type, device_name: body.device_name },
    now,
  });

  return tokenResponse(c, user, session.id, refreshToken);
});

// --- POST /auth/refresh ----------------------------------------------------------------

const refreshSchema = z.object({
  refresh_token: z.string().min(1).max(200),
  pending_rows: z.number().int().min(0).max(1_000_000).optional(),
});

auth.post('/refresh', async (c) => {
  const body = await readJson(c, refreshSchema);
  const db = c.get('db');
  const cfg = c.get('cfg');
  const now = Date.now();

  const session = await db.findSessionByRefreshToken(body.refresh_token);
  if (!session || session.revoked_at !== null || session.expires_at <= now) {
    throw sessionInvalid();
  }
  const user = await db.findUserById(session.user_id);
  if (!user || user.disabled_at !== null || user.deleted_at !== null) {
    throw sessionInvalid();
  }

  await db.updateSessionActivity(session.id, {
    now,
    expires_at: now + refreshTtlMs(cfg, session.client_type),
    pending_rows: body.pending_rows,
  });

  // Reuse the same long-lived refresh token for simplicity (no rotation races).
  return tokenResponse(c, user, session.id, session.refresh_token);
});

// --- POST /auth/logout -----------------------------------------------------------------

auth.post('/logout', requireAuth({ allowPasswordChange: true }), async (c) => {
  const { sid, sub } = c.get('auth');
  const db = c.get('db');
  const now = Date.now();
  await db.revokeSession(sid, now);
  await db.writeAudit({ actorUserId: sub, action: 'auth.logout', targetType: 'session', targetId: sid, now });
  return c.json({ ok: true });
});

// --- POST /auth/change-password --------------------------------------------------------

const changePasswordSchema = z.object({
  old_password: z.string().min(1).max(128),
  new_password: passwordSchema,
});

auth.post('/change-password', requireAuth({ allowPasswordChange: true }), async (c) => {
  const claims = c.get('auth');
  const body = await readJson(c, changePasswordSchema);
  const db = c.get('db');
  const now = Date.now();

  const [user, session] = await Promise.all([
    db.findUserById(claims.sub),
    db.findSessionById(claims.sid),
  ]);
  if (!user || user.disabled_at !== null || user.deleted_at !== null) throw sessionInvalid();
  if (!session || session.revoked_at !== null || session.expires_at <= now) throw sessionInvalid();

  if (!verifyPassword(body.old_password, user.password_hash)) {
    throw invalidCredentials();
  }

  const updated = await db.updateUser(user.id, {
    password_hash: hashPassword(body.new_password),
    must_change_password: false,
    updated_at: now,
  });
  if (!updated || updated === 'exists') throw sessionInvalid();

  await db.revokeUserSessions(user.id, now, claims.sid);
  await db.writeAudit({
    actorUserId: user.id,
    action: 'user.password_changed',
    targetType: 'user',
    targetId: user.id,
    detail: { identifier: user.identifier },
    now,
  });

  return tokenResponse(c, updated, claims.sid, null);
});

// --- GET /me ---------------------------------------------------------------------------

export const me = new Hono<AppEnv>();

me.get('/', requireAuth({ allowPasswordChange: true }), async (c) => {
  const claims = c.get('auth');
  const user = await c.get('db').findUserById(claims.sub);
  if (!user || user.disabled_at !== null || user.deleted_at !== null) throw sessionInvalid();
  return c.json({ user: toUserDto(user) });
});

export default auth;
