const configuredBase = import.meta.env.VITE_API_BASE_URL ? String(import.meta.env.VITE_API_BASE_URL).trim() : '';

function resolveApiBase(): string {
  if (configuredBase) return configuredBase.replace(/\/+$/, '');
  if (typeof window === 'undefined') return 'http://127.0.0.1:8787';
  if (window.location.port === '5174') {
    return `${window.location.protocol}//${window.location.hostname}:8787`;
  }
  return window.location.origin;
}

export const API_BASE = resolveApiBase();
const REFRESH_KEY = 'asset-web.refresh-token';

export interface User {
  id: string;
  identifier: string;
  name: string;
  role: 'admin' | 'user';
  company_code: string;
  must_change_password: boolean;
}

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

export interface MasterData {
  plants: MasterPlant[];
  statuses: MasterStatus[];
  departments: MasterDepartment[];
}

export interface CompanyGroup {
  company_code: string;
  company_name: string;
  plants: { plant: string; plant_name: string }[];
}

export interface PeriodSummary {
  plant: string;
  plant_name: string;
  company_code: string;
  company_name: string;
  period: string;
  book_rows: number;
  counted_rows: number;
  active_counted_rows: number;
  deleted_rows: number;
  book_updated_at: number | null;
  last_counted_at: number | null;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  user: User;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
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

async function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  let response: Response;
  try {
    response = await fetch(API_BASE + path, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new NetworkError(`Không kết nối được tới máy chủ ${API_BASE}.`);
  }
  const text = await response.text();
  let data: { error?: { code?: string; message?: string } } | null = null;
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

function browserDeviceName(): string {
  const browser = /Edg\//.test(navigator.userAgent)
    ? 'Edge'
    : /Chrome\//.test(navigator.userAgent)
      ? 'Chrome'
      : /Firefox\//.test(navigator.userAgent)
        ? 'Firefox'
        : /Safari\//.test(navigator.userAgent)
          ? 'Safari'
          : 'trình duyệt';
  return `Cổng tra cứu (${browser})`;
}

export async function login(identifier: string, password: string): Promise<User> {
  const data = (await send('POST', '/auth/login', {
    identifier,
    password,
    client_type: 'web',
    device_name: browserDeviceName(),
  })) as TokenResponse;
  storeTokens(data);
  return data.user;
}

export async function changePassword(current: string, next: string): Promise<User> {
  const data = await request<TokenResponse>('POST', '/auth/change-password', {
    old_password: current,
    new_password: next,
  });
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

export function getMaster(): Promise<MasterData> {
  return request('GET', '/inventory/master');
}

export function checkPrint(type: 'print' | 'export', plants: string[]) {
  return request('POST', '/inventory/print', { type, plants: [...new Set(plants)] });
}

export async function getPeriods(): Promise<{ rights: string[]; periods: PeriodSummary[]; companies: CompanyGroup[] }> {
  const data = await request<{ rights: string[]; periods: PeriodSummary[]; companies?: CompanyGroup[] }>('GET', '/inventory/periods');
  return {
    rights: data.rights ?? [],
    periods: Array.isArray(data.periods) ? data.periods : [],
    companies: Array.isArray(data.companies) ? data.companies : [],
  };
}

export function getBookData(plant: string, period: string) {
  return request<{ values: unknown[][]; version?: number; archived?: [string, string][] }>(
    'GET', `/inventory/${encodeURIComponent(plant)}/${encodeURIComponent(period)}/data?portal=1`,
  );
}

export function changeAsset(plant: string, period: string, body: {
  operation: 'create' | 'update' | 'archive' | 'repair';
  version: number;
  document: string;
  assetCode: string;
  assetName?: string;
  departmentCode?: string;
  unit?: string;
  quantity?: number;
  statusCode?: string;
  holder?: string;
  usedBy?: string;
}) {
  return request('POST', `/inventory/${encodeURIComponent(plant)}/${encodeURIComponent(period)}/assets`, body);
}

export interface Person {
  identifier: string;
  name: string;
}

export async function getPeople(): Promise<Person[]> {
  return (await request<{ people: Person[] }>('GET', '/inventory/people')).people;
}

export interface Handover {
  id: number;
  action: string;
  at: number;
  by: string;
  period: string;
  changes: { document: string; role: string; before: string; after: string }[];
}

export async function getHandovers(plant: string, period: string, document: string, code: string): Promise<Handover[]> {
  const query = new URLSearchParams({ document, code });
  return (await request<{ entries: Handover[] }>('GET',
    `/inventory/${encodeURIComponent(plant)}/${encodeURIComponent(period)}/history?${query}`)).entries;
}

export function transferAssets(plant: string, period: string, body: {
  version: number;
  assets: { document: string; assetCode: string }[];
  holder?: string;
  usedBy?: string;
}) {
  return request('POST', `/inventory/${encodeURIComponent(plant)}/${encodeURIComponent(period)}/transfer`, body);
}

export async function getReportRecords(plant: string, period: string): Promise<unknown[][]> {
  const data = await request<{ values?: unknown[][] }>(
    'GET',
    `/inventory/${encodeURIComponent(plant)}/${encodeURIComponent(period)}/records?layout=2&portal=1`,
  );
  return Array.isArray(data.values) ? data.values : [];
}

export interface AssetMediaItem {
  image_url: string;
  caption: string | null;
}
export type AssetMediaMap = Record<string, AssetMediaItem>;

export async function getAssetMedia(): Promise<AssetMediaMap> {
  const data = await request<{ media?: AssetMediaMap }>('GET', '/inventory/media');
  return data.media ?? {};
}

export function resolveMediaUrl(imageUrl: string): string {
  if (/^https?:\/\//i.test(imageUrl)) return imageUrl;
  return `${API_BASE}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;
}

export type ExportScope = 'period' | 'quarter' | 'year' | 'range';

export async function exportScopedReport(params: {
  scope: ExportScope;
  companyCode?: string;
  plant: string;
  period?: string;
  fromPeriod?: string;
  toPeriod?: string;
  quarter?: number;
  year?: number;
  includeDeleted?: boolean;
}): Promise<string> {
  if (!accessToken) await refreshSession();
  const search = new URLSearchParams({
    scope: params.scope,
    company_code: params.companyCode || 'ALL',
    plant: params.plant,
    include_deleted: params.includeDeleted === false ? 'false' : 'true',
  });
  if (params.period) search.set('period', params.period);
  if (params.fromPeriod) search.set('from_period', params.fromPeriod);
  if (params.toPeriod) search.set('to_period', params.toPeriod);
  if (params.quarter) search.set('quarter', String(params.quarter));
  if (params.year) search.set('year', String(params.year));

  const response = await fetch(`${API_BASE}/inventory/export?${search.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    let message = `Không xuất được báo cáo (${response.statusText}).`;
    try {
      const json = (await response.json()) as { error?: { message?: string } };
      if (json?.error?.message) message = json.error.message;
    } catch {
      // ignore non-JSON error body
    }
    throw new ApiError(response.status, `http_${response.status}`, message);
  }
  const cd = response.headers.get('Content-Disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(cd);
  const filename = match?.[1] ?? 'BaoCao-KKTS.xlsx';

  const blob = await response.blob();
  const link = document.createElement('a');
  const objectUrl = URL.createObjectURL(blob);
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
  return filename;
}
