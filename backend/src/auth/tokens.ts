import { SignJWT, errors, jwtVerify } from 'jose';
import type { AppConfig } from '../lib/config';
import type { AccessClaims, Role } from '../types';

const ISSUER = 'casla-asset-local';
const AUDIENCE = 'casla-asset-local';

function signingKey(cfg: AppConfig): Uint8Array {
  return new TextEncoder().encode(cfg.jwtSecret);
}

export async function signAccessToken(cfg: AppConfig, claims: AccessClaims): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ sid: claims.sid, role: claims.role, pcr: claims.pcr })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject(claims.sub)
    .setIssuedAt(now)
    .setExpirationTime(now + cfg.accessTtlSeconds)
    .sign(signingKey(cfg));
}

export type VerifyResult =
  | { ok: true; claims: AccessClaims }
  | { ok: false; reason: 'expired' | 'invalid' };

export async function verifyAccessToken(cfg: AppConfig, token: string): Promise<VerifyResult> {
  try {
    const { payload } = await jwtVerify(token, signingKey(cfg), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    });
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.sid !== 'string' ||
      (payload.role !== 'admin' && payload.role !== 'user') ||
      typeof payload.pcr !== 'boolean'
    ) {
      return { ok: false, reason: 'invalid' };
    }
    return {
      ok: true,
      claims: { sub: payload.sub, sid: payload.sid, role: payload.role as Role, pcr: payload.pcr },
    };
  } catch (error) {
    if (error instanceof errors.JWTExpired) return { ok: false, reason: 'expired' };
    return { ok: false, reason: 'invalid' };
  }
}
