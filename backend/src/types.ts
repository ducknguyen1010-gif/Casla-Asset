import type { AppConfig } from './lib/config';
import type { Store } from './lib/store';

export type Role = 'admin' | 'user';
export type ClientType = 'mobile' | 'admin_web' | 'web';

/** Claims carried by the access token. */
export interface AccessClaims {
  sub: string;
  sid: string;
  role: Role;
  pcr: boolean;
}

export type AppEnv = {
  Variables: {
    auth: AccessClaims;
    inventoryUser: { rights: import('./lib/access').Right[]; plants: string[] | null; identifier: string; team: string[]; company_code: string };
    db: Store;
    cfg: AppConfig;
  };
};

export interface UserRow {
  id: string;
  identifier: string;
  name: string;
  role: Role;
  company_code: string;
  password_hash: string;
  must_change_password: boolean;
  disabled_at: number | null;
  deleted_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface SessionRow {
  id: string;
  user_id: string;
  client_type: ClientType;
  device_name: string;
  refresh_token: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  revoked_at: number | null;
  pending_rows: number | null;
  pending_reported_at: number | null;
}

/** The user fields returned to clients. Keeps `locked: false` for compatibility. */
export interface UserDto {
  id: string;
  identifier: string;
  name: string;
  role: Role;
  company_code: string;
  must_change_password: boolean;
  locked: boolean;
  disabled: boolean;
  deleted: boolean;
  created_at: number;
  updated_at: number;
}

export function toUserDto(row: Omit<UserRow, 'password_hash'>): UserDto {
  return {
    id: row.id,
    identifier: row.deleted_at === null ? row.identifier : originalIdentifier(row.identifier),
    name: row.name,
    role: row.role,
    company_code: row.company_code,
    must_change_password: row.must_change_password,
    locked: false,
    disabled: row.disabled_at !== null,
    deleted: row.deleted_at !== null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function originalIdentifier(stored: string): string {
  const match = /^deleted:[^:]+:(.*)$/.exec(stored);
  return match?.[1] ?? stored;
}
