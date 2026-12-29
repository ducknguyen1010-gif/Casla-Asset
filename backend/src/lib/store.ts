import crypto from 'node:crypto';
import { type SupabaseClient, createClient } from '@supabase/supabase-js';
import { isArchived, type SheetCell } from '../inventory/books';
import { type Cell, type LedgerRow, type ReportSummary, buildRowCells, isMarked, markedCells } from '../inventory/ledger';
import type { MasterData } from '../inventory/master';
import type { InventoryRecord } from '../inventory/records';
import { hashPassword } from './password';
import type { ClientType, Role, SessionRow, UserRow } from '../types';

export interface ListUsersInput {
  q?: string;
  role?: Role;
  status: 'all' | 'active' | 'disabled' | 'deleted';
  limit: number;
  offset: number;
}

export interface UserWithSessionCount extends UserRow {
  active_sessions: number;
}

export interface StoredMasterRow {
  plants: MasterData['plants'];
  statuses: MasterData['statuses'];
  departments: MasterData['departments'];
  updated_at: number;
  updated_by: string | null;
}

export interface MasterReference {
  plant: string;
  period: string;
  asset: SheetCell;
  department: SheetCell;
  status: SheetCell;
}

function* bookReferences(book: Pick<InventoryBookRow, 'plant' | 'period' | 'values'>): Generator<MasterReference> {
  // Dòng và sổ đã đánh dấu vẫn có thể khôi phục.
  for (let i = 1; i < book.values.length; i++) {
    const row = book.values[i]!;
    yield { plant: book.plant, period: book.period, asset: row[4] ?? '', department: row[2] ?? '', status: row[8] ?? '' };
  }
}

export interface InventoryBookRow {
  plant: string;
  period: string;
  etag: string;
  values: SheetCell[][];
  row_count: number;
  updated_by: string | null;
  updated_at: number;
}

export interface InventoryBookSummary {
  archived: boolean;
  plant: string;
  period: string;
  etag: string;
  row_count: number;
  updated_by: string | null;
  updated_at: number;
}

export interface PendingDeviceRow {
  id: string;
  device_name: string;
  last_seen_at: number;
  pending_rows: number;
  pending_reported_at: number;
  report_id: number | null;
  report_at: number | null;
  rejected: number | null;
  user_id: string;
  identifier: string;
  name: string;
}

export interface AuditInput {
  actorUserId: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  detail?: Record<string, unknown> | null;
  now?: number;
}

export interface AuditRow {
  id: number;
  actor_user_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown> | null;
  created_at: number;
  actor_identifier: string | null;
  actor_name: string | null;
}

export interface AssetMediaRow {
  asset_code: string;
  image_url: string;
  caption: string | null;
  updated_at: number;
}

export interface Store {
  // Users
  findUserByIdentifier(identifier: string): Promise<UserRow | null>;
  findUserById(id: string): Promise<UserRow | null>;
  listUsers(input: ListUsersInput, now: number): Promise<{ users: UserWithSessionCount[]; total: number }>;
  countOtherActiveAdmins(excludeId: string): Promise<number>;
  createUser(input: {
    identifier: string;
    name: string;
    role: Role;
    company_code: string;
    password_hash: string;
    must_change_password: boolean;
    now: number;
  }): Promise<UserRow | 'exists'>;
  updateUser(
    id: string,
    patch: {
      identifier?: string;
      name?: string;
      role?: Role;
      company_code?: string;
      password_hash?: string;
      must_change_password?: boolean;
      disabled_at?: number | null;
      updated_at: number;
    },
  ): Promise<UserRow | 'exists' | null>;
  softDeleteUser(id: string, now: number): Promise<UserRow | null>;
  ensureDefaultAdmin(input: { identifier: string; name: string; password: string }): Promise<boolean>;

  // Sessions
  createSession(input: {
    user_id: string;
    client_type: ClientType;
    device_name: string;
    refresh_token: string;
    now: number;
    expires_at: number;
  }): Promise<SessionRow>;
  findSessionByRefreshToken(refreshToken: string): Promise<SessionRow | null>;
  findSessionById(id: string): Promise<SessionRow | null>;
  updateSessionActivity(
    id: string,
    input: { now: number; expires_at: number; pending_rows?: number },
  ): Promise<void>;
  updateSessionPendingRows(id: string, pendingRows: number, now: number): Promise<void>;
  revokeSession(id: string, now: number): Promise<boolean>;
  revokeUserSessions(userId: string, now: number, exceptSessionId?: string): Promise<void>;
  listUserSessions(userId: string, includeEnded: boolean, now: number): Promise<SessionRow[]>;
  listPendingDevices(now: number): Promise<PendingDeviceRow[]>;

  // Master data
  getMasterData(): Promise<StoredMasterRow | null>;
  hasPlantInventory(plant: string): Promise<boolean>;
  masterReferences(plant?: string): AsyncIterable<MasterReference>;
  saveMasterData(data: MasterData, userId: string, now: number, expected?: number | null): Promise<boolean>;

  // Inventory books (DataKK)
  listBooks(): Promise<InventoryBookSummary[]>;
  getBook(plant: string, period: string): Promise<InventoryBookRow | null>;
  replaceBook(book: InventoryBookRow, expectedVersion: number): Promise<boolean>;
  insertBook(book: InventoryBookRow): Promise<boolean>;
  listMarkedBooks(): Promise<InventoryBookRow[]>;

  // Inventory rows
  listInventoryRows(plant: string, period: string): Promise<LedgerRow[]>;
  insertInventoryRows(input: {
    plant: string;
    period: string;
    taker: string;
    receivedAt: number;
    records: InventoryRecord[];
  }): Promise<{ transaction_id: string; status: 'written' | 'duplicate' }[]>;
  markRowDeleted(input: {
    plant: string;
    period: string;
    transaction_id: string;
    user: string;
    device: string;
    receivedAt: number;
  }): Promise<'marked' | 'already_marked' | 'not_found'>;
  listReportSummaries(): Promise<ReportSummary[]>;

  // Asset media
  listAssetMedia(): Promise<AssetMediaRow[]>;
  upsertAssetMedia(items: AssetMediaRow[]): Promise<void>;

  // Audit
  latestPolicy(): Promise<{ id: number; policy: unknown } | null>;
  savePolicy(revision: number, policy: unknown, actor: string, detail: Record<string, unknown>): Promise<boolean>;
  accessTargets(ids: string[]): Promise<Pick<UserRow, 'id' | 'identifier' | 'company_code'>[]>;
  writeAudit(input: AuditInput): Promise<void>;
  listAudit(input: { action?: string; search?: string; before?: number; limit: number }): Promise<{
    entries: AuditRow[];
    next_before: number | null;
  }>;
  getAuditTrace(id: number): Promise<unknown | null>;
  /** Audit rows that may change who manages or uses the asset, newest first. */
  listHandovers(plant: string, assetCode: string): Promise<AuditRow[]>;
}

// shortcut: an asset's history shows its latest 100 changes, add paging when one asset passes that.
const HANDOVER_LIMIT = 100;
const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');
const num = (value: unknown): number => Number(value);
const optNum = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));

/** Per-(plant, period) in-process queue so concurrent batches get strictly sequential `seq`. */
class PeriodLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, job: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(job);
    const wrapped = current.finally(() => {
      if (this.tails.get(key) === wrapped) this.tails.delete(key);
    });
    this.tails.set(key, wrapped);
    return current;
  }
}

function mapUserRow(raw: Record<string, unknown>): UserRow {
  return {
    id: String(raw.id),
    identifier: String(raw.identifier),
    name: String(raw.name),
    role: raw.role as Role,
    company_code: String(raw.company_code),
    password_hash: String(raw.password_hash),
    must_change_password: Boolean(raw.must_change_password),
    disabled_at: optNum(raw.disabled_at),
    deleted_at: optNum(raw.deleted_at),
    created_at: num(raw.created_at),
    updated_at: num(raw.updated_at),
  };
}

function mapSessionRow(raw: Record<string, unknown>): SessionRow {
  return {
    id: String(raw.id),
    user_id: String(raw.user_id),
    client_type: raw.client_type as ClientType,
    device_name: String(raw.device_name),
    refresh_token: String(raw.refresh_token),
    created_at: num(raw.created_at),
    last_seen_at: num(raw.last_seen_at),
    expires_at: num(raw.expires_at),
    revoked_at: optNum(raw.revoked_at),
    pending_rows: optNum(raw.pending_rows),
    pending_reported_at: optNum(raw.pending_reported_at),
  };
}

function mapLedgerRow(raw: Record<string, unknown>): LedgerRow {
  const cells = Array.isArray(raw.cells)
    ? raw.cells.map((cell): Cell => (typeof cell === 'number' || typeof cell === 'string' ? cell : ''))
    : [];
  return {
    transaction_id: String(raw.transaction_id),
    seq: num(raw.seq),
    cells,
    deleted: Boolean(raw.deleted) || isMarked(cells),
    received_at: num(raw.received_at),
  };
}

function isUniqueError(error: { code?: string; message?: string } | null): boolean {
  return error?.code === '23505' || /duplicate key/i.test(error?.message ?? '');
}

export class SupabaseStore implements Store {
  private readonly client: SupabaseClient;
  private readonly lock = new PeriodLock();

  constructor(supabaseUrl: string, serviceRoleKey: string) {
    this.client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async findUserByIdentifier(identifier: string): Promise<UserRow | null> {
    const { data, error } = await this.client
      .from('users')
      .select('*')
      .ilike('identifier', escapeLike(identifier))
      .is('deleted_at', null);
    if (error) throw new Error(`findUserByIdentifier failed: ${error.message}`);
    const match = (data ?? []).find((row) => String(row.identifier).toLowerCase() === identifier.toLowerCase());
    return match ? mapUserRow(match) : null;
  }

  async findUserById(id: string): Promise<UserRow | null> {
    const { data, error } = await this.client.from('users').select('*').eq('id', id).maybeSingle();
    if (error) throw new Error(`findUserById failed: ${error.message}`);
    return data ? mapUserRow(data) : null;
  }

  async listUsers(input: ListUsersInput, now: number): Promise<{ users: UserWithSessionCount[]; total: number }> {
    let query = this.client.from('users').select('*', { count: 'exact' });
    if (input.status === 'all') query = query.is('deleted_at', null);
    else if (input.status === 'active') query = query.is('deleted_at', null).is('disabled_at', null);
    else if (input.status === 'disabled') query = query.is('deleted_at', null).not('disabled_at', 'is', null);
    else if (input.status === 'deleted') query = query.not('deleted_at', 'is', null);

    if (input.role) query = query.eq('role', input.role);
    if (input.q) {
      const pattern = `%${escapeLike(input.q)}%`;
      query = query.or(`identifier.ilike.${pattern},name.ilike.${pattern}`);
    }

    const { data, count, error } = await query
      .order('created_at', { ascending: false })
      .order('identifier', { ascending: true })
      .range(input.offset, input.offset + input.limit - 1);
    if (error) throw new Error(`listUsers failed: ${error.message}`);

    const users = (data ?? []).map(mapUserRow);
    const ids = users.map((u) => u.id);
    const sessionCounts = new Map<string, number>();
    if (ids.length > 0) {
      const { data: sessions, error: sessError } = await this.client
        .from('sessions')
        .select('user_id')
        .in('user_id', ids)
        .is('revoked_at', null)
        .gt('expires_at', now);
      if (sessError) throw new Error(`listUsers sessions failed: ${sessError.message}`);
      for (const s of sessions ?? []) {
        const uid = String(s.user_id);
        sessionCounts.set(uid, (sessionCounts.get(uid) ?? 0) + 1);
      }
    }

    return {
      users: users.map((u) => ({ ...u, active_sessions: sessionCounts.get(u.id) ?? 0 })),
      total: count ?? users.length,
    };
  }

  async countOtherActiveAdmins(excludeId: string): Promise<number> {
    const { count, error } = await this.client
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .is('disabled_at', null)
      .is('deleted_at', null)
      .neq('id', excludeId);
    if (error) throw new Error(`countOtherActiveAdmins failed: ${error.message}`);
    return count ?? 0;
  }

  async createUser(input: {
    identifier: string;
    name: string;
    role: Role;
    company_code: string;
    password_hash: string;
    must_change_password: boolean;
    now: number;
  }): Promise<UserRow | 'exists'> {
    const { data, error } = await this.client
      .from('users')
      .insert({
        id: crypto.randomUUID(),
        identifier: input.identifier,
        name: input.name,
        role: input.role,
        company_code: input.company_code,
        password_hash: input.password_hash,
        must_change_password: input.must_change_password,
        disabled_at: null,
        deleted_at: null,
        created_at: input.now,
        updated_at: input.now,
      })
      .select('*')
      .single();
    if (error) {
      if (isUniqueError(error)) return 'exists';
      throw new Error(`createUser failed: ${error.message}`);
    }
    return mapUserRow(data);
  }

  async updateUser(
    id: string,
    patch: {
      identifier?: string;
      name?: string;
      role?: Role;
      company_code?: string;
      password_hash?: string;
      must_change_password?: boolean;
      disabled_at?: number | null;
      updated_at: number;
    },
  ): Promise<UserRow | 'exists' | null> {
    const { data, error } = await this.client
      .from('users')
      .update(patch)
      .eq('id', id)
      .is('deleted_at', null)
      .select('*')
      .maybeSingle();
    if (error) {
      if (isUniqueError(error)) return 'exists';
      throw new Error(`updateUser failed: ${error.message}`);
    }
    return data ? mapUserRow(data) : null;
  }

  async softDeleteUser(id: string, now: number): Promise<UserRow | null> {
    const existing = await this.findUserById(id);
    if (!existing || existing.deleted_at !== null) return null;
    const { data, error } = await this.client
      .from('users')
      .update({
        deleted_at: now,
        disabled_at: existing.disabled_at ?? now,
        identifier: `deleted:${existing.id}:${existing.identifier}`,
        updated_at: now,
      })
      .eq('id', id)
      .is('deleted_at', null)
      .select('*')
      .maybeSingle();
    if (error) throw new Error(`softDeleteUser failed: ${error.message}`);
    return data ? mapUserRow(data) : null;
  }

  async ensureDefaultAdmin(input: { identifier: string; name: string; password: string }): Promise<boolean> {
    const { count, error } = await this.client
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .is('disabled_at', null)
      .is('deleted_at', null);
    if (error) throw new Error(`ensureDefaultAdmin failed: ${error.message}`);
    if ((count ?? 0) > 0) return false;
    if (!input.password.trim()) throw new Error('Cần đặt DEFAULT_ADMIN_PASSWORD để tạo tài khoản quản trị.');

    const now = Date.now();
    const created = await this.createUser({
      identifier: input.identifier,
      name: input.name,
      role: 'admin',
      company_code: '*',
      password_hash: hashPassword(input.password),
      must_change_password: false,
      now,
    });
    return created !== 'exists';
  }

  async createSession(input: {
    user_id: string;
    client_type: ClientType;
    device_name: string;
    refresh_token: string;
    now: number;
    expires_at: number;
  }): Promise<SessionRow> {
    const { data, error } = await this.client
      .from('sessions')
      .insert({
        id: crypto.randomUUID(),
        user_id: input.user_id,
        client_type: input.client_type,
        device_name: input.device_name,
        refresh_token: input.refresh_token,
        created_at: input.now,
        last_seen_at: input.now,
        expires_at: input.expires_at,
        revoked_at: null,
      })
      .select('*')
      .single();
    if (error) throw new Error(`createSession failed: ${error.message}`);
    return mapSessionRow(data);
  }

  async findSessionByRefreshToken(refreshToken: string): Promise<SessionRow | null> {
    const { data, error } = await this.client
      .from('sessions')
      .select('*')
      .eq('refresh_token', refreshToken)
      .maybeSingle();
    if (error) throw new Error(`findSessionByRefreshToken failed: ${error.message}`);
    return data ? mapSessionRow(data) : null;
  }

  async findSessionById(id: string): Promise<SessionRow | null> {
    const { data, error } = await this.client.from('sessions').select('*').eq('id', id).maybeSingle();
    if (error) throw new Error(`findSessionById failed: ${error.message}`);
    return data ? mapSessionRow(data) : null;
  }

  async updateSessionActivity(
    id: string,
    input: { now: number; expires_at: number; pending_rows?: number },
  ): Promise<void> {
    const patch: Record<string, unknown> = {
      last_seen_at: input.now,
      expires_at: input.expires_at,
    };
    if (input.pending_rows !== undefined) {
      patch.pending_rows = input.pending_rows;
      patch.pending_reported_at = input.now;
    }
    const { error } = await this.client.from('sessions').update(patch).eq('id', id);
    if (error) throw new Error(`updateSessionActivity failed: ${error.message}`);
  }

  async updateSessionPendingRows(id: string, pendingRows: number, now: number): Promise<void> {
    const { error } = await this.client
      .from('sessions')
      .update({ pending_rows: pendingRows, pending_reported_at: now })
      .eq('id', id)
      .is('revoked_at', null);
    if (error) throw new Error(`updateSessionPendingRows failed: ${error.message}`);
  }

  async revokeSession(id: string, now: number): Promise<boolean> {
    const { data, error } = await this.client
      .from('sessions')
      .update({ revoked_at: now })
      .eq('id', id)
      .is('revoked_at', null)
      .select('id');
    if (error) throw new Error(`revokeSession failed: ${error.message}`);
    return (data?.length ?? 0) > 0;
  }

  async revokeUserSessions(userId: string, now: number, exceptSessionId?: string): Promise<void> {
    let query = this.client.from('sessions').update({ revoked_at: now }).eq('user_id', userId).is('revoked_at', null);
    if (exceptSessionId) query = query.neq('id', exceptSessionId);
    const { error } = await query;
    if (error) throw new Error(`revokeUserSessions failed: ${error.message}`);
  }

  async listUserSessions(userId: string, includeEnded: boolean, now: number): Promise<SessionRow[]> {
    let query = this.client.from('sessions').select('*').eq('user_id', userId);
    if (!includeEnded) query = query.is('revoked_at', null).gt('expires_at', now);
    const { data, error } = await query.order('last_seen_at', { ascending: false }).limit(100);
    if (error) throw new Error(`listUserSessions failed: ${error.message}`);
    return (data ?? []).map(mapSessionRow);
  }

  async listPendingDevices(now: number): Promise<PendingDeviceRow[]> {
    const { data: sessions, error } = await this.client
      .from('sessions')
      .select('*')
      .in('client_type', ['mobile', 'web'])
      .gt('pending_rows', 0)
      .is('revoked_at', null)
      .gt('expires_at', now)
      .order('pending_reported_at', { ascending: true })
      .limit(200);
    if (error) throw new Error(`listPendingDevices failed: ${error.message}`);
    if (!sessions || sessions.length === 0) return [];

    const userIds = [...new Set(sessions.map((s) => String(s.user_id)))];
    const sessionIds = sessions.map((s) => String(s.id));

    const [{ data: users }, { data: reports }] = await Promise.all([
      this.client.from('users').select('id, identifier, name').in('id', userIds),
      this.client
        .from('audit_log')
        .select('id, actor_user_id, target_id, detail, created_at')
        .eq('action', 'inventory.queue_report')
        .in('target_id', sessionIds)
        .order('id', { ascending: false }),
    ]);

    const userMap = new Map((users ?? []).map((u) => [String(u.id), u]));
    const latestReport = new Map<string, Record<string, unknown>>();
    for (const r of reports ?? []) {
      const tid = String(r.target_id);
      if (!latestReport.has(tid)) latestReport.set(tid, r);
    }

    return sessions.map((s) => {
      const row = mapSessionRow(s);
      const user = userMap.get(row.user_id);
      const report = latestReport.get(row.id);
      const detail = (report?.detail ?? null) as Record<string, unknown> | null;
      const matches =
        report &&
        String(report.actor_user_id) === row.user_id &&
        typeof detail?.rows === 'number' &&
        detail.rows === row.pending_rows;
      return {
        id: row.id,
        device_name: row.device_name,
        last_seen_at: row.last_seen_at,
        pending_rows: row.pending_rows ?? 0,
        pending_reported_at: row.pending_reported_at ?? row.last_seen_at,
        report_id: matches ? num(report.id) : null,
        report_at: matches ? num(report.created_at) : null,
        rejected: matches && typeof detail?.rejected === 'number' ? detail.rejected : null,
        user_id: row.user_id,
        identifier: String(user?.identifier ?? ''),
        name: String(user?.name ?? ''),
      };
    });
  }

  async getMasterData(): Promise<StoredMasterRow | null> {
    const { data, error } = await this.client.from('master_data').select('*').eq('id', 1).maybeSingle();
    if (error) throw new Error(`getMasterData failed: ${error.message}`);
    if (!data) return null;

    let updatedBy: string | null = null;
    if (data.updated_by) {
      const user = await this.findUserById(String(data.updated_by));
      updatedBy = user?.identifier ?? null;
    }

    return {
      plants: Array.isArray(data.plants) ? (data.plants as MasterData['plants']) : [],
      statuses: Array.isArray(data.statuses) ? (data.statuses as MasterData['statuses']) : [],
      departments: Array.isArray(data.departments) ? (data.departments as MasterData['departments']) : [],
      updated_at: num(data.updated_at),
      updated_by: updatedBy,
    };
  }

  async saveMasterData(data: MasterData, userId: string, now: number, expected?: number | null): Promise<boolean> {
    const row = {
      id: 1,
      plants: data.plants,
      statuses: data.statuses,
      departments: data.departments,
      updated_by: userId,
      updated_at: now,
    };
    const table = this.client.from('master_data');
    const query = expected === undefined ? table.upsert(row)
      : expected === null ? table.insert(row)
      : table.update(row).eq('id', 1).eq('updated_at', expected);
    const { data: saved, error } = await query.select('id').maybeSingle();
    if (error?.code === '23505' && expected === null) return false;
    if (error) throw new Error(`saveMasterData failed: ${error.message}`);
    return saved !== null;
  }

  async hasPlantInventory(plant: string): Promise<boolean> {
    for (const table of ['inventory_books', 'inventory_rows']) {
      const { data, error } = await this.client.from(table).select('plant').eq('plant', plant).limit(1);
      if (error) throw new Error(`hasPlantInventory failed: ${error.message}`);
      if (data.length) return true;
    }
    return false;
  }

  async *masterReferences(plant?: string): AsyncGenerator<MasterReference> {
    for (let from = 0; ; ) {
      let query = this.client.from('inventory_books').select('plant,period,values').order('plant').order('period');
      if (plant) query = query.eq('plant', plant);
      const { data, error } = await query.range(from, from + 4);
      if (error) throw new Error(`masterReferences books failed: ${error.message}`);
      if (!data.length) break;
      for (const book of data) yield* bookReferences(book);
      from += data.length;
    }
    for (let from = 0; ; ) {
      let query = this.client.from('inventory_rows')
        .select('plant,period,asset:cells->>4,department:cells->>2,status:cells->>10')
        .order('plant').order('period').order('transaction_id');
      if (plant) query = query.eq('plant', plant);
      const { data, error } = await query.range(from, from + 999);
      if (error) throw new Error(`masterReferences rows failed: ${error.message}`);
      if (!data.length) break;
      yield* data;
      from += data.length;
    }
  }

  async listBooks(): Promise<InventoryBookSummary[]> {
    const { data, error } = await this.client
      .from('inventory_books')
      .select('plant, period, etag, row_count, updated_by, updated_at, mark:values->0->>30')
      .order('updated_at', { ascending: false });
    if (error) throw new Error(`listBooks failed: ${error.message}`);
    if (!data || data.length === 0) return [];

    const userIds = [...new Set(data.map((b) => b.updated_by).filter((id): id is string => Boolean(id)))];
    const userMap = new Map<string, string>();
    if (userIds.length > 0) {
      const { data: users } = await this.client.from('users').select('id, identifier').in('id', userIds);
      for (const u of users ?? []) userMap.set(String(u.id), String(u.identifier));
    }

    return data.map((b) => ({
      archived: b.mark === 'DELETED',
      plant: String(b.plant),
      period: String(b.period),
      etag: String(b.etag),
      row_count: num(b.row_count),
      updated_by: b.updated_by ? (userMap.get(String(b.updated_by)) ?? null) : null,
      updated_at: num(b.updated_at),
    }));
  }

  async getBook(plant: string, period: string): Promise<InventoryBookRow | null> {
    const { data, error } = await this.client
      .from('inventory_books')
      .select('*')
      .eq('plant', plant)
      .eq('period', period)
      .maybeSingle();
    if (error) throw new Error(`getBook failed: ${error.message}`);
    if (!data) return null;
    return {
      plant: String(data.plant),
      period: String(data.period),
      etag: String(data.etag),
      values: Array.isArray(data.values) ? (data.values as SheetCell[][]) : [],
      row_count: num(data.row_count),
      updated_by: data.updated_by ? String(data.updated_by) : null,
      updated_at: num(data.updated_at),
    };
  }

  async replaceBook(book: InventoryBookRow, expectedVersion: number): Promise<boolean> {
    const { plant, period, ...changes } = book;
    const { data, error } = await this.client.from('inventory_books').update(changes)
      .eq('plant', plant).eq('period', period).eq('updated_at', expectedVersion).select('plant');
    if (error) throw new Error(`replaceBook failed: ${error.message}`);
    return data.length === 1;
  }

  async insertBook(book: InventoryBookRow): Promise<boolean> {
    const { error } = await this.client.from('inventory_books').insert(book);
    if (error?.code === '23505') return false;
    if (error) throw new Error(`insertBook failed: ${error.message}`);
    return true;
  }

  async listMarkedBooks(): Promise<InventoryBookRow[]> {
    const books: InventoryBookRow[] = [];
    for (let from = 0; ; from += 50) {
      const { data, error } = await this.client.from('inventory_books').select('*')
        .contains('values', JSON.stringify([['DELETED']]))
        .order('plant').order('period').range(from, from + 49);
      if (error) throw new Error(`listMarkedBooks failed: ${error.message}`);
      books.push(...data);
      if (data.length < 50) return books;
    }
  }

  async listInventoryRows(plant: string, period: string): Promise<LedgerRow[]> {
    const rows: LedgerRow[] = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await this.client
        .from('inventory_rows')
        .select('transaction_id, seq, cells, deleted, received_at')
        .eq('plant', plant)
        .eq('period', period)
        .order('seq', { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw new Error(`listInventoryRows failed: ${error.message}`);
      const batch = (data ?? []).map(mapLedgerRow);
      rows.push(...batch);
      if (batch.length < pageSize) break;
    }
    return rows;
  }

  async insertInventoryRows(input: {
    plant: string;
    period: string;
    taker: string;
    receivedAt: number;
    records: InventoryRecord[];
  }): Promise<{ transaction_id: string; status: 'written' | 'duplicate' }[]> {
    return this.lock.run(`${input.plant}-${input.period}`, async () => {
      const ids = input.records.map((r) => r.transaction_id);
      const { data: existingData, error: existErr } = await this.client
        .from('inventory_rows')
        .select('transaction_id')
        .eq('plant', input.plant)
        .eq('period', input.period)
        .in('transaction_id', ids);
      if (existErr) throw new Error(`insertInventoryRows lookup failed: ${existErr.message}`);
      const existing = new Set((existingData ?? []).map((r) => String(r.transaction_id)));

      const { data: lastRow, error: maxErr } = await this.client
        .from('inventory_rows')
        .select('seq')
        .eq('plant', input.plant)
        .eq('period', input.period)
        .order('seq', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (maxErr) throw new Error(`insertInventoryRows seq failed: ${maxErr.message}`);
      let nextSeq = lastRow ? num(lastRow.seq) + 1 : 1;

      const toInsert: Record<string, unknown>[] = [];
      const insertedIds = new Set<string>();
      for (const record of input.records) {
        if (existing.has(record.transaction_id)) continue;
        const seq = nextSeq++;
        insertedIds.add(record.transaction_id);
        toInsert.push({
          plant: input.plant,
          period: input.period,
          transaction_id: record.transaction_id,
          seq,
          cells: buildRowCells(record, input.taker, input.receivedAt, seq),
          deleted: false,
          received_at: input.receivedAt,
        });
      }

      if (toInsert.length > 0) {
        const { error: insErr } = await this.client.from('inventory_rows').insert(toInsert);
        if (insErr) throw new Error(`insertInventoryRows insert failed: ${insErr.message}`);
      }

      return input.records.map((record) => ({
        transaction_id: record.transaction_id,
        status: insertedIds.has(record.transaction_id) ? ('written' as const) : ('duplicate' as const),
      }));
    });
  }

  async markRowDeleted(input: {
    plant: string;
    period: string;
    transaction_id: string;
    user: string;
    device: string;
    receivedAt: number;
  }): Promise<'marked' | 'already_marked' | 'not_found'> {
    return this.lock.run(`${input.plant}-${input.period}`, async () => {
      const { data, error } = await this.client
        .from('inventory_rows')
        .select('cells, deleted')
        .eq('plant', input.plant)
        .eq('period', input.period)
        .eq('transaction_id', input.transaction_id)
        .maybeSingle();
      if (error) throw new Error(`markRowDeleted lookup failed: ${error.message}`);
      if (!data) return 'not_found';

      const cells = Array.isArray(data.cells)
        ? data.cells.map((cell): Cell => (typeof cell === 'number' || typeof cell === 'string' ? cell : ''))
        : [];
      if (Boolean(data.deleted) || isMarked(cells)) return 'already_marked';

      const nextCells = markedCells(cells, input.device, input.user, input.receivedAt);
      const { error: updErr } = await this.client
        .from('inventory_rows')
        .update({ cells: nextCells, deleted: true })
        .eq('plant', input.plant)
        .eq('period', input.period)
        .eq('transaction_id', input.transaction_id);
      if (updErr) throw new Error(`markRowDeleted update failed: ${updErr.message}`);
      return 'marked';
    });
  }

  async listReportSummaries(): Promise<ReportSummary[]> {
    const map = new Map<string, ReportSummary>();
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await this.client
        .from('inventory_rows')
        .select('plant, period, deleted, received_at')
        .order('plant', { ascending: true })
        .order('period', { ascending: true })
        .order('transaction_id')
        .range(from, from + pageSize - 1);
      if (error) throw new Error(`listReportSummaries failed: ${error.message}`);
      const rows = data ?? [];
      for (const r of rows) {
        const plant = String(r.plant);
        const period = String(r.period);
        const key = `${plant}-${period}`;
        const existing = map.get(key) ?? {
          plant,
          period,
          rows: 0,
          active_rows: 0,
          deleted_rows: 0,
          last_received_at: null,
        };
        existing.rows++;
        if (r.deleted) existing.deleted_rows++;
        else existing.active_rows++;
        const receivedAt = num(r.received_at);
        if (existing.last_received_at === null || receivedAt > existing.last_received_at) {
          existing.last_received_at = receivedAt;
        }
        map.set(key, existing);
      }
      if (rows.length < pageSize) break;
    }

    return [...map.values()].sort(
      (a, b) => b.period.localeCompare(a.period) || a.plant.localeCompare(b.plant),
    );
  }

  async listAssetMedia(): Promise<AssetMediaRow[]> {
    const data: Record<string, unknown>[] = [];
    for (let from = 0; ; from += 1000) {
      const page = await this.client.from('asset_media').select('asset_code, image_url, caption, updated_at')
        .order('asset_code').range(from, from + 999);
      if (page.error) throw new Error(`listAssetMedia failed: ${page.error.message}`);
      data.push(...page.data);
      if (page.data.length < 1000) break;
    }
    return data.map((r) => ({
      asset_code: String(r.asset_code),
      image_url: String(r.image_url),
      caption: r.caption ? String(r.caption) : null,
      updated_at: num(r.updated_at),
    }));
  }

  async upsertAssetMedia(items: AssetMediaRow[]): Promise<void> {
    if (items.length === 0) return;
    const { error } = await this.client.from('asset_media').upsert(items, { onConflict: 'asset_code' });
    if (error) throw new Error(`upsertAssetMedia failed: ${error.message}`);
  }

  async latestPolicy() {
    const { data, error } = await this.client.from('access_policy').select('revision,policy').eq('id', 1).single();
    if (error) throw new Error('Cannot read access policy: ' + error.message);
    return { id: num(data.revision), policy: data.policy };
  }

  async savePolicy(revision: number, policy: unknown, actor: string, detail: Record<string, unknown>) {
    const { data, error } = await this.client.rpc('save_access_policy', {
      expected_revision: revision, next_policy: policy, actor, event_detail: detail,
    });
    if (error) throw new Error('Cannot save access policy: ' + error.message);
    return data === true;
  }

  async accessTargets(ids: string[]) {
    const users: Pick<UserRow, 'id' | 'identifier' | 'company_code'>[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await this.client.from('users').select('id,identifier,company_code')
        .in('id', ids.slice(i, i + 100)).is('deleted_at', null);
      if (error) throw new Error('Cannot verify access targets: ' + error.message);
      users.push(...data);
    }
    return users;
  }

  async writeAudit(input: AuditInput): Promise<void> {
    const { error } = await this.client.from('audit_log').insert({
      actor_user_id: input.actorUserId,
      action: input.action,
      target_type: input.targetType ?? null,
      target_id: input.targetId ?? null,
      detail: input.detail ?? null,
      created_at: input.now ?? Date.now(),
    });
    if (error) throw new Error(`writeAudit failed: ${error.message}`);
  }

  async listAudit(input: { action?: string; search?: string; before?: number; limit: number }): Promise<{
    entries: AuditRow[];
    next_before: number | null;
  }> {
    let query = this.client.from('audit_log').select('*').order('id', { ascending: false });
    if (input.before !== undefined) query = query.lt('id', input.before);
    if (input.action) {
      if (input.action.endsWith('.*')) {
        query = query.like('action', `${escapeLike(input.action.slice(0, -1))}%`);
      } else {
        query = query.eq('action', input.action);
      }
    }

    // Fetch a bit more when searching in-memory across JSON trace fields.
    const fetchLimit = input.search ? Math.max(input.limit * 4, 200) : input.limit;
    const { data, error } = await query.limit(fetchLimit);
    if (error) throw new Error(`listAudit failed: ${error.message}`);

    const rawRows = data ?? [];
    const actorIds = [...new Set(rawRows.map((r) => r.actor_user_id).filter((id): id is string => Boolean(id)))];
    const actorMap = new Map<string, { identifier: string; name: string }>();
    if (actorIds.length > 0) {
      const { data: users } = await this.client.from('users').select('id, identifier, name').in('id', actorIds);
      for (const u of users ?? []) {
        actorMap.set(String(u.id), { identifier: String(u.identifier), name: String(u.name) });
      }
    }

    const term = input.search?.toLowerCase();
    const entries: AuditRow[] = [];
    for (const r of rawRows) {
      const actor = r.actor_user_id ? actorMap.get(String(r.actor_user_id)) : undefined;
      const rawDetail = (r.detail ?? null) as Record<string, unknown> | null;
      if (term) {
        const hay = JSON.stringify({
          actor: actor?.identifier ?? '',
          action: r.action,
          detail: rawDetail,
        }).toLowerCase();
        if (!hay.includes(term)) continue;
      }
      const cleanDetail = rawDetail ? { ...rawDetail } : null;
      if (cleanDetail) delete cleanDetail.trace;
      if (cleanDetail) delete cleanDetail.policy;
      entries.push({
        id: num(r.id),
        actor_user_id: r.actor_user_id ? String(r.actor_user_id) : null,
        action: String(r.action),
        target_type: r.target_type ? String(r.target_type) : null,
        target_id: r.target_id ? String(r.target_id) : null,
        detail: cleanDetail,
        created_at: num(r.created_at),
        actor_identifier: actor?.identifier ?? null,
        actor_name: actor?.name ?? null,
      });
      if (entries.length >= input.limit) break;
    }

    // A search reads one stretch of rows at a time: with few matches in it, older rows are still unread.
    const last = entries.length === input.limit ? entries.at(-1)!.id
      : rawRows.length === fetchLimit ? num(rawRows.at(-1)!.id) : null;
    return { entries, next_before: last };
  }

  async listHandovers(plant: string, assetCode: string): Promise<AuditRow[]> {
    const rows = () => this.client.from('audit_log').select('*').eq('detail->>plant', plant)
      .order('id', { ascending: false }).limit(HANDOVER_LIMIT);
    // The list is matched as JSON text, so the code needs the same escaping.
    const inList = `%"${escapeLike(JSON.stringify(assetCode).slice(1, -1))} (%`;
    const [bulk, single] = await Promise.all([
      rows().in('action', ['asset.transfer', 'book.uploaded']).like('detail->>moves', inList),
      rows().in('action', ['asset.create', 'asset.update']).eq('target_id', assetCode),
    ]);
    const error = bulk.error ?? single.error;
    if (error) throw new Error(`listHandovers failed: ${error.message}`);
    const found = [...bulk.data ?? [], ...single.data ?? []].sort((a, b) => num(b.id) - num(a.id)).slice(0, HANDOVER_LIMIT);
    const ids = [...new Set(found.flatMap(r => r.actor_user_id ? [String(r.actor_user_id)] : []))];
    const { data: users, error: failed } = ids.length
      ? await this.client.from('users').select('id, identifier, name').in('id', ids) : { data: [], error: null };
    if (failed) throw new Error(`listHandovers failed: ${failed.message}`);
    const actors = new Map((users ?? []).map(u => [String(u.id), u]));
    return found.map(r => ({
      id: num(r.id), actor_user_id: r.actor_user_id ? String(r.actor_user_id) : null, action: String(r.action),
      target_type: r.target_type, target_id: r.target_id, detail: r.detail, created_at: num(r.created_at),
      actor_identifier: actors.get(String(r.actor_user_id))?.identifier ?? null,
      actor_name: actors.get(String(r.actor_user_id))?.name ?? null,
    }));
  }

  async getAuditTrace(id: number): Promise<unknown | null> {
    const { data, error } = await this.client
      .from('audit_log')
      .select('detail')
      .eq('id', id)
      .in('action', ['inventory.write_failed', 'inventory.write_accepted', 'inventory.queue_report'])
      .maybeSingle();
    if (error) throw new Error(`getAuditTrace failed: ${error.message}`);
    const detail = data?.detail as Record<string, unknown> | null;
    return detail?.trace ?? null;
  }
}

/** In-memory Store implementation used by unit/integration tests. */
export class MemoryStore implements Store {
  private readonly users = new Map<string, UserRow>();
  private readonly sessions = new Map<string, SessionRow>();
  private master: StoredMasterRow | null = null;
  private readonly books = new Map<string, InventoryBookRow>();
  private readonly rows = new Map<string, Map<string, LedgerRow>>();
  private readonly media = new Map<string, AssetMediaRow>();
  private readonly audits: {
    id: number;
    actor_user_id: string | null;
    action: string;
    target_type: string | null;
    target_id: string | null;
    detail: Record<string, unknown> | null;
    created_at: number;
  }[] = [];
  private nextAuditId = 1;
  private readonly lock = new PeriodLock();

  async findUserByIdentifier(identifier: string): Promise<UserRow | null> {
    const target = identifier.toLowerCase();
    for (const user of this.users.values()) {
      if (user.deleted_at === null && user.identifier.toLowerCase() === target) {
        return { ...user };
      }
    }
    return null;
  }

  async findUserById(id: string): Promise<UserRow | null> {
    const user = this.users.get(id);
    return user ? { ...user } : null;
  }

  async listUsers(input: ListUsersInput, now: number): Promise<{ users: UserWithSessionCount[]; total: number }> {
    const q = input.q?.toLowerCase();
    const filtered = [...this.users.values()].filter((u) => {
      if (input.status === 'all' && u.deleted_at !== null) return false;
      if (input.status === 'active' && (u.deleted_at !== null || u.disabled_at !== null)) return false;
      if (input.status === 'disabled' && (u.deleted_at !== null || u.disabled_at === null)) return false;
      if (input.status === 'deleted' && u.deleted_at === null) return false;
      if (input.role && u.role !== input.role) return false;
      if (q && !u.identifier.toLowerCase().includes(q) && !u.name.toLowerCase().includes(q)) return false;
      return true;
    });
    filtered.sort((a, b) => b.created_at - a.created_at || a.identifier.localeCompare(b.identifier));
    const slice = filtered.slice(input.offset, input.offset + input.limit);
    return {
      total: filtered.length,
      users: slice.map((u) => {
        const active_sessions = [...this.sessions.values()].filter(
          (s) => s.user_id === u.id && s.revoked_at === null && s.expires_at > now,
        ).length;
        return { ...u, active_sessions };
      }),
    };
  }

  async countOtherActiveAdmins(excludeId: string): Promise<number> {
    return [...this.users.values()].filter(
      (u) => u.id !== excludeId && u.role === 'admin' && u.disabled_at === null && u.deleted_at === null,
    ).length;
  }

  async createUser(input: {
    identifier: string;
    name: string;
    role: Role;
    company_code: string;
    password_hash: string;
    must_change_password: boolean;
    now: number;
  }): Promise<UserRow | 'exists'> {
    if (await this.findUserByIdentifier(input.identifier)) return 'exists';
    const user: UserRow = {
      id: crypto.randomUUID(),
      identifier: input.identifier,
      name: input.name,
      role: input.role,
      company_code: input.company_code,
      password_hash: input.password_hash,
      must_change_password: input.must_change_password,
      disabled_at: null,
      deleted_at: null,
      created_at: input.now,
      updated_at: input.now,
    };
    this.users.set(user.id, user);
    return { ...user };
  }

  async updateUser(
    id: string,
    patch: {
      identifier?: string;
      name?: string;
      role?: Role;
      company_code?: string;
      password_hash?: string;
      must_change_password?: boolean;
      disabled_at?: number | null;
      updated_at: number;
    },
  ): Promise<UserRow | 'exists' | null> {
    const existing = this.users.get(id);
    if (!existing || existing.deleted_at !== null) return null;
    if (patch.identifier && patch.identifier.toLowerCase() !== existing.identifier.toLowerCase()) {
      const taken = await this.findUserByIdentifier(patch.identifier);
      if (taken && taken.id !== id) return 'exists';
    }
    const updated: UserRow = { ...existing, ...patch };
    this.users.set(id, updated);
    return { ...updated };
  }

  async softDeleteUser(id: string, now: number): Promise<UserRow | null> {
    const existing = this.users.get(id);
    if (!existing || existing.deleted_at !== null) return null;
    const updated: UserRow = {
      ...existing,
      deleted_at: now,
      disabled_at: existing.disabled_at ?? now,
      identifier: `deleted:${existing.id}:${existing.identifier}`,
      updated_at: now,
    };
    this.users.set(id, updated);
    return { ...updated };
  }

  async ensureDefaultAdmin(input: { identifier: string; name: string; password: string }): Promise<boolean> {
    const hasAdmin = [...this.users.values()].some(
      (u) => u.role === 'admin' && u.disabled_at === null && u.deleted_at === null,
    );
    if (hasAdmin) return false;
    if (!input.password.trim()) throw new Error('Cần đặt DEFAULT_ADMIN_PASSWORD để tạo tài khoản quản trị.');
    const res = await this.createUser({
      identifier: input.identifier,
      name: input.name,
      role: 'admin',
      company_code: '*',
      password_hash: hashPassword(input.password),
      must_change_password: false,
      now: Date.now(),
    });
    return res !== 'exists';
  }

  async createSession(input: {
    user_id: string;
    client_type: ClientType;
    device_name: string;
    refresh_token: string;
    now: number;
    expires_at: number;
  }): Promise<SessionRow> {
    const session: SessionRow = {
      id: crypto.randomUUID(),
      user_id: input.user_id,
      client_type: input.client_type,
      device_name: input.device_name,
      refresh_token: input.refresh_token,
      created_at: input.now,
      last_seen_at: input.now,
      expires_at: input.expires_at,
      revoked_at: null,
      pending_rows: null,
      pending_reported_at: null,
    };
    this.sessions.set(session.id, session);
    return { ...session };
  }

  async findSessionByRefreshToken(refreshToken: string): Promise<SessionRow | null> {
    for (const s of this.sessions.values()) {
      if (s.refresh_token === refreshToken) return { ...s };
    }
    return null;
  }

  async findSessionById(id: string): Promise<SessionRow | null> {
    const s = this.sessions.get(id);
    return s ? { ...s } : null;
  }

  async updateSessionActivity(
    id: string,
    input: { now: number; expires_at: number; pending_rows?: number },
  ): Promise<void> {
    const s = this.sessions.get(id);
    if (!s) return;
    s.last_seen_at = input.now;
    s.expires_at = input.expires_at;
    if (input.pending_rows !== undefined) {
      s.pending_rows = input.pending_rows;
      s.pending_reported_at = input.now;
    }
  }

  async updateSessionPendingRows(id: string, pendingRows: number, now: number): Promise<void> {
    const s = this.sessions.get(id);
    if (!s || s.revoked_at !== null) return;
    s.pending_rows = pendingRows;
    s.pending_reported_at = now;
  }

  async revokeSession(id: string, now: number): Promise<boolean> {
    const s = this.sessions.get(id);
    if (!s || s.revoked_at !== null) return false;
    s.revoked_at = now;
    return true;
  }

  async revokeUserSessions(userId: string, now: number, exceptSessionId?: string): Promise<void> {
    for (const s of this.sessions.values()) {
      if (s.user_id === userId && s.revoked_at === null && s.id !== exceptSessionId) {
        s.revoked_at = now;
      }
    }
  }

  async listUserSessions(userId: string, includeEnded: boolean, now: number): Promise<SessionRow[]> {
    return [...this.sessions.values()]
      .filter((s) => s.user_id === userId && (includeEnded || (s.revoked_at === null && s.expires_at > now)))
      .sort((a, b) => b.last_seen_at - a.last_seen_at)
      .slice(0, 100)
      .map((s) => ({ ...s }));
  }

  async listPendingDevices(now: number): Promise<PendingDeviceRow[]> {
    return [...this.sessions.values()]
      .filter(
        (s) =>
          (s.client_type === 'mobile' || s.client_type === 'web') &&
          (s.pending_rows ?? 0) > 0 &&
          s.revoked_at === null &&
          s.expires_at > now,
      )
      .sort((a, b) => (a.pending_reported_at ?? 0) - (b.pending_reported_at ?? 0))
      .map((s) => {
        const user = this.users.get(s.user_id);
        const report = [...this.audits]
          .reverse()
          .find((a) => a.action === 'inventory.queue_report' && a.target_id === s.id);
        const matches =
          report &&
          report.actor_user_id === s.user_id &&
          typeof report.detail?.rows === 'number' &&
          report.detail.rows === s.pending_rows;
        return {
          id: s.id,
          device_name: s.device_name,
          last_seen_at: s.last_seen_at,
          pending_rows: s.pending_rows ?? 0,
          pending_reported_at: s.pending_reported_at ?? s.last_seen_at,
          report_id: matches ? report.id : null,
          report_at: matches ? report.created_at : null,
          rejected: matches && typeof report.detail?.rejected === 'number' ? report.detail.rejected : null,
          user_id: s.user_id,
          identifier: user?.identifier ?? '',
          name: user?.name ?? '',
        };
      });
  }

  async getMasterData(): Promise<StoredMasterRow | null> {
    return this.master ? structuredClone(this.master) : null;
  }

  async saveMasterData(data: MasterData, userId: string, now: number, expected?: number | null): Promise<boolean> {
    if (expected !== undefined && (this.master?.updated_at ?? null) !== expected) return false;
    const user = this.users.get(userId);
    this.master = {
      plants: structuredClone(data.plants),
      statuses: structuredClone(data.statuses),
      departments: structuredClone(data.departments),
      updated_at: now,
      updated_by: user?.identifier ?? null,
    };
    return true;
  }

  async hasPlantInventory(plant: string): Promise<boolean> {
    return [...this.books.values()].some(book => book.plant === plant) ||
      [...this.rows.keys()].some(key => key.startsWith(plant + '-'));
  }

  async *masterReferences(plant?: string): AsyncGenerator<MasterReference> {
    for (const book of this.books.values()) {
      if (!plant || plant === book.plant) yield* bookReferences(book);
    }
    for (const [key, rows] of this.rows) {
      const [factory, period] = key.split('-');
      if (plant && plant !== factory) continue;
      for (const { cells } of rows.values()) {
        yield { plant: factory!, period: period!, asset: cells[4]!, department: cells[2]!, status: cells[10]! };
      }
    }
  }

  async listBooks(): Promise<InventoryBookSummary[]> {
    return [...this.books.values()]
      .sort((a, b) => b.updated_at - a.updated_at)
      .map((b) => ({
        archived: isArchived(b.values[0]!),
        plant: b.plant,
        period: b.period,
        etag: b.etag,
        row_count: b.row_count,
        updated_by: b.updated_by ? (this.users.get(b.updated_by)?.identifier ?? null) : null,
        updated_at: b.updated_at,
      }));
  }

  async getBook(plant: string, period: string): Promise<InventoryBookRow | null> {
    const book = this.books.get(`${plant}-${period}`);
    return book ? structuredClone(book) : null;
  }

  async replaceBook(book: InventoryBookRow, expectedVersion: number): Promise<boolean> {
    if (this.books.get(`${book.plant}-${book.period}`)?.updated_at !== expectedVersion) return false;
    this.books.set(`${book.plant}-${book.period}`, structuredClone(book));
    return true;
  }

  async insertBook(book: InventoryBookRow): Promise<boolean> {
    const key = `${book.plant}-${book.period}`;
    if (this.books.has(key)) return false;
    this.books.set(key, structuredClone(book));
    return true;
  }

  async listMarkedBooks(): Promise<InventoryBookRow[]> {
    return structuredClone([...this.books.values()].filter(book => book.values.some(isArchived)));
  }

  async listInventoryRows(plant: string, period: string): Promise<LedgerRow[]> {
    const map = this.rows.get(`${plant}-${period}`);
    if (!map) return [];
    return [...map.values()].sort((a, b) => a.seq - b.seq).map((r) => structuredClone(r));
  }

  async insertInventoryRows(input: {
    plant: string;
    period: string;
    taker: string;
    receivedAt: number;
    records: InventoryRecord[];
  }): Promise<{ transaction_id: string; status: 'written' | 'duplicate' }[]> {
    const key = `${input.plant}-${input.period}`;
    return this.lock.run(key, async () => {
      let map = this.rows.get(key);
      if (!map) {
        map = new Map();
        this.rows.set(key, map);
      }
      let nextSeq = [...map.values()].reduce((max, r) => Math.max(max, r.seq), 0) + 1;
      return input.records.map((record) => {
        if (map!.has(record.transaction_id)) {
          return { transaction_id: record.transaction_id, status: 'duplicate' as const };
        }
        const seq = nextSeq++;
        map!.set(record.transaction_id, {
          transaction_id: record.transaction_id,
          seq,
          cells: buildRowCells(record, input.taker, input.receivedAt, seq),
          deleted: false,
          received_at: input.receivedAt,
        });
        return { transaction_id: record.transaction_id, status: 'written' as const };
      });
    });
  }

  async markRowDeleted(input: {
    plant: string;
    period: string;
    transaction_id: string;
    user: string;
    device: string;
    receivedAt: number;
  }): Promise<'marked' | 'already_marked' | 'not_found'> {
    const key = `${input.plant}-${input.period}`;
    return this.lock.run(key, async () => {
      const row = this.rows.get(key)?.get(input.transaction_id);
      if (!row) return 'not_found';
      if (row.deleted || isMarked(row.cells)) return 'already_marked';
      row.cells = markedCells(row.cells, input.device, input.user, input.receivedAt);
      row.deleted = true;
      return 'marked';
    });
  }

  async listReportSummaries(): Promise<ReportSummary[]> {
    const summaries: ReportSummary[] = [];
    for (const [key, map] of this.rows.entries()) {
      if (map.size === 0) continue;
      const [plant, period] = key.split('-');
      let active_rows = 0;
      let deleted_rows = 0;
      let last_received_at: number | null = null;
      for (const r of map.values()) {
        if (r.deleted) deleted_rows++;
        else active_rows++;
        if (last_received_at === null || r.received_at > last_received_at) last_received_at = r.received_at;
      }
      summaries.push({
        plant: plant!,
        period: period!,
        rows: map.size,
        active_rows,
        deleted_rows,
        last_received_at,
      });
    }
    return summaries.sort((a, b) => b.period.localeCompare(a.period) || a.plant.localeCompare(b.plant));
  }

  async listAssetMedia(): Promise<AssetMediaRow[]> {
    return [...this.media.values()].map((m) => ({ ...m }));
  }

  async upsertAssetMedia(items: AssetMediaRow[]): Promise<void> {
    for (const item of items) {
      this.media.set(item.asset_code, { ...item });
    }
  }

  private access: { id: number; policy: unknown } | null = null;

  async latestPolicy() {
    return structuredClone(this.access);
  }

  async savePolicy(revision: number, policy: unknown, actor: string, detail: Record<string, unknown>) {
    if ((this.access?.id ?? 0) !== revision) return false;
    const previous = this.access;
    this.access = { id: revision + 1, policy: structuredClone(policy) };
    try {
      await this.writeAudit({ actorUserId: actor, action: 'access.update', targetType: 'permissions',
        targetId: String(revision), detail });
      return true;
    } catch (error) {
      this.access = previous;
      throw error;
    }
  }

  async accessTargets(ids: string[]) {
    return [...this.users.values()].filter(u => ids.includes(u.id) && u.deleted_at === null);
  }

  async writeAudit(input: AuditInput): Promise<void> {
    this.audits.push({
      id: this.nextAuditId++,
      actor_user_id: input.actorUserId,
      action: input.action,
      target_type: input.targetType ?? null,
      target_id: input.targetId ?? null,
      detail: input.detail ? structuredClone(input.detail) : null,
      created_at: input.now ?? Date.now(),
    });
  }

  async listAudit(input: { action?: string; search?: string; before?: number; limit: number }): Promise<{
    entries: AuditRow[];
    next_before: number | null;
  }> {
    const term = input.search?.toLowerCase();
    const filtered = [...this.audits]
      .reverse()
      .filter((a) => {
        if (input.before !== undefined && a.id >= input.before) return false;
        if (input.action) {
          if (input.action.endsWith('.*')) {
            if (!a.action.startsWith(input.action.slice(0, -1))) return false;
          } else if (a.action !== input.action) return false;
        }
        if (term) {
          const actor = a.actor_user_id ? this.users.get(a.actor_user_id) : undefined;
          const hay = JSON.stringify({ actor: actor?.identifier ?? '', action: a.action, detail: a.detail }).toLowerCase();
          if (!hay.includes(term)) return false;
        }
        return true;
      })
      .slice(0, input.limit);

    const entries = filtered.map((a) => {
      const actor = a.actor_user_id ? this.users.get(a.actor_user_id) : undefined;
      const cleanDetail = a.detail ? { ...a.detail } : null;
      if (cleanDetail) delete cleanDetail.trace;
      if (cleanDetail) delete cleanDetail.policy;
      return {
        id: a.id,
        actor_user_id: a.actor_user_id,
        action: a.action,
        target_type: a.target_type,
        target_id: a.target_id,
        detail: cleanDetail,
        created_at: a.created_at,
        actor_identifier: actor?.identifier ?? null,
        actor_name: actor?.name ?? null,
      };
    });

    return {
      entries,
      next_before: entries.length === input.limit ? (entries.at(-1)?.id ?? null) : null,
    };
  }

  async listHandovers(plant: string, assetCode: string): Promise<AuditRow[]> {
    return this.audits.filter(a => a.detail?.plant === plant && (Array.isArray(a.detail.moves)
      ? a.detail.moves.some(text => String(text).startsWith(`${assetCode} (`))
      : ['asset.create', 'asset.update'].includes(a.action) && a.target_id === assetCode))
      .reverse().slice(0, HANDOVER_LIMIT).map(a => {
        const actor = a.actor_user_id ? this.users.get(a.actor_user_id) : undefined;
        return { ...a, actor_identifier: actor?.identifier ?? null, actor_name: actor?.name ?? null };
      });
  }

  async getAuditTrace(id: number): Promise<unknown | null> {
    const entry = this.audits.find(
      (a) =>
        a.id === id &&
        (a.action === 'inventory.write_failed' ||
          a.action === 'inventory.write_accepted' ||
          a.action === 'inventory.queue_report'),
    );
    return entry?.detail?.trace ?? null;
  }
}
