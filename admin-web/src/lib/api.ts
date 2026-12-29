export const API_BASE = String(import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8787').replace(/\/+$/, '');
const REFRESH_KEY = 'admin-web.refresh-token';

export type Role = 'admin' | 'user';

export const ALL_COMPANIES = '*';
export const COMPANY_CODE_PATTERN = /^(\*|[0-9A-Za-z]{1,10})$/;

// Built-in title ids, in display order. Admins may add titles and rename these.
export const titles: Partial<Record<string, string>> = { staff: 'Nhân viên', specialist: 'Chuyên viên', lead: 'Quản lý nhóm',
  manager: 'Quản lý nhà máy', director: 'Quản lý công ty', it: 'IT', legacy: 'Chưa gán' };
const BUILT_IN = Object.keys(titles);
/** Ids in display order: the database does not keep key order. */
export function titleIds(names: Record<string, string>) {
  const rank = (id: string) => BUILT_IN.includes(id) ? BUILT_IN.indexOf(id) : BUILT_IN.length;
  return Object.keys(names).sort((a, b) => rank(a) - rank(b) || names[a]!.localeCompare(names[b]!, 'vi'));
}
export const titleScopes: Partial<Record<string, string>> = {
  staff: 'Chỉ xem tài sản mình quản lý hoặc đang sử dụng.',
  specialist: 'Phụ trách tài sản của các nhà máy được chọn.',
  lead: 'Chỉ xem tài sản của mình và của các nhân viên được chọn.',
  manager: 'Phụ trách các nhà máy được chọn trong một công ty.',
  director: 'Phụ trách một hoặc nhiều công ty.',
  it: 'Cập nhật sửa chữa cho thiết bị của các nhà máy được chọn.',
};
export const actions = { view: 'Xem tài sản đứng tên, đang sử dụng', view_all: 'Xem toàn bộ tài sản nhà máy', create: 'Tạo tài sản', update: 'Sửa tài sản',
  transfer: 'Giao, bàn giao tài sản',
  archive: 'Đánh dấu xóa tài sản', repair: 'Cập nhật sửa chữa, hủy phế', print: 'In tem QR', export: 'Xuất và in báo cáo', count: 'Ghi và chỉnh kiểm kê' };
export type Group = string;
export type Right = keyof typeof actions;
export type Matrix = Record<Group, Right[]>;
export interface Assignment {
  group: Group;
  overrides: Partial<Record<Right, boolean>>;
  plants: string[] | null;
  people?: string[];
}
export const getAccess = () => request<{ groups: Matrix; names: Record<Group, string>; revision: number }>('GET', '/admin/access');
export const saveAccess = (body: { revision: number } & ({ groups: Matrix; names: Record<Group, string> } |
  (Omit<Assignment, 'plants'> & { ids: string[]; plants?: string[] | null }))) =>
  request('POST', '/admin/access', body);

export interface User {
  access?: Assignment & { rights?: Right[] };
  revision?: number;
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
  active_sessions?: number;
}

export interface SessionInfo {
  id: string;
  client_type: 'mobile' | 'admin_web' | 'web';
  device_name: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  revoked_at: number | null;
  pending_rows: number | null;
  pending_reported_at: number | null;
  active: boolean;
  current: boolean;
}

export interface AuditEntry {
  id: number;
  actor_identifier: string | null;
  actor_name: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown> | null;
  created_at: number;
}

export type ImportStatus = 'created' | 'updated' | 'unchanged' | 'exists' | 'rejected';
export interface ImportResult {
  results: { identifier: string; status: ImportStatus; reason?: string }[];
  summary: Record<ImportStatus, number>;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  user: User;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class NetworkError extends Error {}

let accessToken: string | null = null;
let refreshing: Promise<User> | null = null;
const sessionEndedListeners = new Set<() => void>();

export function onSessionEnded(listener: () => void): () => void {
  sessionEndedListeners.add(listener);
  return () => sessionEndedListeners.delete(listener);
}

function endSession(): void {
  accessToken = null;
  localStorage.removeItem(REFRESH_KEY);
  for (const listener of sessionEndedListeners) listener();
}

function storeTokens(data: TokenResponse): void {
  accessToken = data.access_token;
  if (data.refresh_token) localStorage.setItem(REFRESH_KEY, data.refresh_token);
}

export function hasStoredSession(): boolean {
  return localStorage.getItem(REFRESH_KEY) !== null;
}

async function send(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<unknown> {
  const isFile = body instanceof Blob;
  let response: Response;
  try {
    response = await fetch(API_BASE + path, {
      method,
      headers: { ...(body === undefined || isFile ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : isFile ? body : JSON.stringify(body),
    });
  } catch {
    throw new NetworkError(`Không kết nối được tới máy chủ ${API_BASE}.`);
  }
  const text = await response.text();
  let data: { error?: { code?: string; message?: string; details?: unknown } } | null = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error?.code ?? `http_${response.status}`,
      data?.error?.message ?? response.statusText,
      data?.error?.details,
    );
  }
  return data;
}

async function doRefresh(): Promise<User> {
  const refreshToken = localStorage.getItem(REFRESH_KEY);
  if (!refreshToken) {
    endSession();
    throw new ApiError(401, 'session_invalid', 'No session.');
  }
  try {
    const data = (await send('POST', '/auth/refresh', { refresh_token: refreshToken })) as TokenResponse;
    storeTokens(data);
    return data.user;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'session_invalid') endSession();
    throw error;
  }
}

export function refreshSession(): Promise<User> {
  refreshing ??= doRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!accessToken) await refreshSession();
  const authorized = () => send(method, path, body, { Authorization: `Bearer ${accessToken}` });
  try {
    return (await authorized()) as T;
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'token_expired' || error.code === 'unauthorized')) {
      await refreshSession();
      return (await authorized()) as T;
    }
    if (error instanceof ApiError && error.code === 'session_invalid') endSession();
    throw error;
  }
}

function deviceName(): string {
  const browser = /Edg\//.test(navigator.userAgent)
    ? 'Edge'
    : /Chrome\//.test(navigator.userAgent)
      ? 'Chrome'
      : /Firefox\//.test(navigator.userAgent)
        ? 'Firefox'
        : /Safari\//.test(navigator.userAgent)
          ? 'Safari'
          : 'trình duyệt';
  return `Web quản trị (${browser})`;
}

// --- Session -------------------------------------------------------------------------

export async function login(identifier: string, password: string): Promise<User> {
  const data = (await send('POST', '/auth/login', {
    identifier,
    password,
    client_type: 'admin_web',
    device_name: deviceName(),
  })) as TokenResponse;
  storeTokens(data);
  return data.user;
}

export async function logout(): Promise<void> {
  try {
    if (accessToken) await request('POST', '/auth/logout');
  } finally {
    endSession();
  }
}

export async function changeOwnPassword(_identifier: string, oldPassword: string, newPassword: string): Promise<User> {
  const data = await request<TokenResponse>('POST', '/auth/change-password', {
    old_password: oldPassword,
    new_password: newPassword,
  });
  storeTokens(data);
  return data.user;
}

// --- Users ---------------------------------------------------------------------------

export interface UserListParams {
  q?: string;
  role?: Role | '';
  status?: 'all' | 'active' | 'disabled' | 'deleted';
  limit?: number;
  offset?: number;
}

export interface UserList {
  users: User[];
  total: number;
  limit: number;
  offset: number;
}

export function listUsers(params: UserListParams = {}): Promise<UserList> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const query = search.toString();
  return request('GET', `/admin/users${query ? `?${query}` : ''}`);
}

/** Every account that is not deleted. */
export async function listAllUsers(): Promise<User[]> {
  const all: User[] = [];
  for (;;) {
    const { users, total } = await listUsers({ limit: 200, offset: all.length });
    all.push(...users);
    if (!users.length || all.length >= total) return all;
  }
}

export async function createUser(input: {
  identifier: string;
  name: string;
  role: Role;
  companyCode: string;
  password: string;
  mustChangePassword: boolean;
}): Promise<User> {
  const data = await request<{ user: User }>('POST', '/admin/users', {
    identifier: input.identifier,
    name: input.name,
    role: input.role,
    company_code: input.companyCode,
    password: input.password,
    must_change_password: input.mustChangePassword,
  });
  return data.user;
}

export async function updateUser(
  id: string,
  patch: { name?: string; identifier?: string; role?: Role; company_code?: string; disabled?: boolean; unlock?: true },
): Promise<User> {
  const data = await request<{ user: User }>('PATCH', `/admin/users/${id}`, patch);
  return data.user;
}

export function deleteUser(id: string): Promise<void> {
  return request('DELETE', `/admin/users/${id}`);
}

export async function resetPassword(id: string, password: string): Promise<void> {
  await request('POST', `/admin/users/${id}/reset-password`, { password });
}

export async function listSessions(userId: string): Promise<SessionInfo[]> {
  const data = await request<{ sessions: SessionInfo[] }>('GET', `/admin/users/${userId}/sessions`);
  return data.sessions;
}

export function revokeSession(sessionId: string): Promise<void> {
  return request('DELETE', `/admin/sessions/${sessionId}`);
}

export interface ImportUser {
  identifier: string;
  name: string;
  role: Role;
  company_code?: string;
  password: string;
}

export const IMPORT_BATCH_SIZE = 25;

export function importUsers(users: ImportUser[], updateExisting: boolean): Promise<ImportResult> {
  return request('POST', '/admin/users/import', { users, update_existing: updateExisting });
}

// --- Sync health & Reports -----------------------------------------------------------

export interface SyncDevice {
  id: string;
  device_name: string;
  last_seen_at: number;
  pending_rows: number;
  pending_reported_at: number;
  report_id?: number | null;
  report_at?: number | null;
  rejected?: number | null;
  user_id: string;
  identifier: string;
  name: string;
}

export interface SyncHealth {
  devices: SyncDevice[];
  now: number;
}

export function getSyncHealth(): Promise<SyncHealth> {
  return request('GET', '/admin/sync-health');
}

export interface ReportSummary {
  plant: string;
  period: string;
  rows: number;
  active_rows: number;
  deleted_rows: number;
  last_received_at: number | null;
}

export function listReports(): Promise<{ reports: ReportSummary[]; now: number }> {
  return request('GET', '/admin/reports');
}

export async function exportReportExcel(plant: string, period: string, includeDeleted = true): Promise<void> {
  if (!accessToken) await refreshSession();
  const query = includeDeleted ? '' : '?include_deleted=false';
  const url = `${API_BASE}/admin/reports/${encodeURIComponent(plant)}/${encodeURIComponent(period)}/export${query}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    throw new ApiError(response.status, `http_${response.status}`, `Không xuất được file Excel (${response.statusText}).`);
  }
  const blob = await response.blob();
  const link = document.createElement('a');
  const objectUrl = URL.createObjectURL(blob);
  link.href = objectUrl;
  link.download = `BBKK-${plant}-${period}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

// --- DataKK books (Supabase) ---------------------------------------------------------

export interface InventoryBookSummary {
  plant: string;
  period: string;
  etag: string;
  row_count: number;
  updated_by: string | null;
  updated_at: number;
}

export function listBooks(): Promise<{ books: InventoryBookSummary[] }> {
  return request('GET', '/admin/books');
}

export function uploadBook(
  plant: string,
  period: string,
  values: (string | number)[][],
): Promise<{ ok: boolean; plant: string; period: string; row_count: number }> {
  return request('PUT', `/admin/books/${encodeURIComponent(plant)}/${encodeURIComponent(period)}`, { values });
}

/** Uses the same endpoints as Portal. `book` is "plant/period". */
export const getBookAssets = (book: string) =>
  request<{ values: (string | number)[][]; version?: number }>('GET', `/inventory/${book}/data?portal=1`);

export const transferAssets = (book: string, body: {
  version: number; assets: { document: string; assetCode: string }[]; holder?: string; usedBy?: string;
}) => request<{ moved: number }>('POST', `/inventory/${book}/transfer`, body);

export function archiveBook(book: InventoryBookSummary): Promise<void> {
  return request('DELETE', `/admin/books/${book.plant}/${book.period}?version=${book.updated_at}`);
}

export interface ArchivedEntry {
  plant: string;
  period: string;
  version: number;
  index: number;
  bookArchived: boolean;
  count: number;
  document: string;
  assetCode: string;
  assetName: string;
  department: string;
  markedAt: number | null;
  markedBy: string;
}

export function listArchives(): Promise<{ entries: ArchivedEntry[] }> {
  return request('GET', '/admin/archives');
}

export function restoreEntry({ plant, period, version, index }: ArchivedEntry): Promise<void> {
  return request('POST', `/admin/books/${plant}/${period}/restore`, { version, index });
}

// --- Audit ---------------------------------------------------------------------------

type TransactionIssue = { field: string; reason: string };
export interface TransactionTrace {
  issues: TransactionIssue[];
  records: {
    values: Record<string, unknown>;
    issues: TransactionIssue[];
    result: 'written' | 'duplicate' | 'rejected' | 'device_rejected' | 'pending';
    plant?: string;
    period?: string;
    error?: string | null;
  }[];
}

export function getTransactionTrace(id: number): Promise<TransactionTrace> {
  return request('GET', `/admin/audit/${id}/transactions`);
}

export function listAudit(params: { action?: string; search?: string; before?: number; limit?: number } = {}): Promise<{
  entries: AuditEntry[];
  next_before: number | null;
}> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const query = search.toString();
  return request('GET', `/admin/audit${query ? `?${query}` : ''}`);
}

// --- Master data ---------------------------------------------------------------------

export interface MasterPlant {
  company_code: string;
  company_name: string;
  plant: string;
  plant_name: string;
}

export interface MasterStatus {
  code: string;
  name: string;
  default_quantity: number | null;
}

export interface MasterDepartment {
  plant: string;
  code: string;
  name: string;
}

export interface MasterUpload {
  plants: MasterPlant[];
  statuses: MasterStatus[];
  departments: MasterDepartment[];
}

export interface StoredMaster {
  plants: MasterPlant[] | null;
  statuses: MasterStatus[] | null;
  departments: MasterDepartment[] | null;
  updated_at: number | null;
  updated_by: string | null;
}

export async function getMasterData(): Promise<StoredMaster> {
  const stored = await request<StoredMaster>('GET', '/admin/master-data');
  return {
    ...stored,
    statuses: stored.statuses?.map((entry) => ({ ...entry, default_quantity: entry.default_quantity ?? null })) ?? null,
    departments: stored.departments ?? (stored.plants === null ? null : []),
  };
}

export type MasterEntry = { [K in keyof MasterUpload]: { kind: K; entry: MasterUpload[K][number] } }[keyof MasterUpload];

type MasterChange = MasterEntry & ({ action?: 'create' } | { action: 'edit' | 'delete'; updated_at: number });
export function saveMasterData(data: MasterChange | (MasterUpload & { updated_at: number | null })): Promise<{ plants: number; statuses: number; departments: number }> {
  return request('POST', '/admin/master-data', data);
}

// --- Mobile app releases -------------------------------------------------------------

export interface AppRelease {
  version: string;
  build: number;
  notes: string;
  mandatory: boolean;
  size: number;
  sha256: string;
  file: string;
  released_at: number;
  released_by: string;
  download_url: string;
}

export interface AppReleaseList {
  releases: AppRelease[];
  min_build: number;
  download_page_url: string;
}

export function listAppReleases(): Promise<AppReleaseList> {
  return request('GET', '/admin/app-releases');
}

async function optionalSha256Hex(file: Blob): Promise<string | undefined> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function uploadAppRelease(
  file: File,
  input: { version: string; build: number; notes: string; mandatory: boolean },
): Promise<AppRelease> {
  const sha256 = await optionalSha256Hex(file);
  const query = new URLSearchParams({
    version: input.version,
    build: String(input.build),
    mandatory: String(input.mandatory),
    notes: input.notes,
    ...(sha256 ? { sha256 } : {}),
  });
  const apk = new Blob([file], { type: 'application/vnd.android.package-archive' });
  const data = await request<{ release: AppRelease }>('POST', `/admin/app-releases?${query}`, apk);
  return data.release;
}

export async function updateAppRelease(build: number, patch: { notes?: string; mandatory?: boolean }): Promise<AppRelease> {
  const data = await request<{ release: AppRelease }>('PATCH', `/admin/app-releases/${build}`, patch);
  return data.release;
}

export async function deleteAppRelease(build: number): Promise<void> {
  await request('DELETE', `/admin/app-releases/${build}`);
}
