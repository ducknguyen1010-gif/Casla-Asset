import path from 'node:path';

export interface AppConfig {
  host: string;
  port: number;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  jwtSecret: string;
  /** Access token lifetime in seconds (default: 30 days). */
  accessTtlSeconds: number;
  /** Mobile refresh token lifetime in seconds (default: 365 days). */
  refreshTtlMobileSeconds: number;
  /** Admin / web refresh token lifetime in seconds (default: 90 days). */
  refreshTtlAdminSeconds: number;
  defaultAdminId: string;
  defaultAdminName: string;
  defaultAdminPassword: string;
  releasesDir: string;
}

function intEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const releasesDir = env.RELEASES_DIR?.trim() || './storage/releases';
  return {
    host: env.HOST?.trim() || '0.0.0.0',
    port: intEnv(env.PORT, 8787),
    supabaseUrl: env.SUPABASE_URL?.trim() || '',
    supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '',
    jwtSecret: env.JWT_SECRET?.trim() || 'casla-asset-local-secret-change-me',
    accessTtlSeconds: intEnv(env.ACCESS_TTL, 30 * 24 * 60 * 60),
    refreshTtlMobileSeconds: intEnv(env.REFRESH_TTL_MOBILE, 365 * 24 * 60 * 60),
    refreshTtlAdminSeconds: intEnv(env.REFRESH_TTL_ADMIN, 90 * 24 * 60 * 60),
    defaultAdminId: env.DEFAULT_ADMIN_ID?.trim() || 'admin',
    defaultAdminName: env.DEFAULT_ADMIN_NAME?.trim() || 'Quản trị viên',
    defaultAdminPassword: env.DEFAULT_ADMIN_PASSWORD || '',
    releasesDir: path.resolve(releasesDir),
  };
}
