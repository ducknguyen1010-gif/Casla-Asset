import { accessFor, accessPolicy, type Right } from '../lib/access';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { buildScopedReportWorkbook, type ScopedReportSection } from '../inventory/export-excel';
import { assetChange, assetTransfer, belongsTo, bookConflict, bookKey, commitBookChange, getNamed, HOLDER_TITLE, isArchived, isRepairStatus,
  isScrapped, markArchived, moveText, parseMove, personCode, setNamed, STATUS_AT_TITLE, USER_TITLE, type SheetCell } from '../inventory/books';
import { cellText, PERIOD_PATTERN, PLANT_PATTERN, periodFileNames } from '../inventory/files';
import { COLUMN, formatReportPayload, type LedgerRow } from '../inventory/ledger';
import { masterNotFound, plantForbidden, plantNotFound } from '../inventory/master';
import {
  RECORDS_PER_BATCH_MAX,
  TRANSACTION_ID_PATTERN,
  deleteMarkBodySchema,
  recordsBodySchema,
  vietnamStamp,
  type InventoryRecord,
} from '../inventory/records';
import { transactionTrace } from '../inventory/transaction-trace';
import { ApiError, readJson, readQuery, sessionInvalid } from '../lib/http';
import { sha256Hex } from '../lib/password';
import { ALL_COMPANIES } from '../lib/validation';
import type { AppEnv } from '../types';

const inventory = new Hono<AppEnv>();

const SHEET_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

inventory.use('*', async (c, next) => {
  const user = await c.get('db').findUserById(c.get('auth').sub);
  if (!user || user.disabled_at !== null || user.deleted_at !== null) throw sessionInvalid();
  const { rights, plants, people = [] } = accessFor(user, await accessPolicy(c.get('db')));
  const team = people.length && !rights.includes('view_all') ? await c.get('db').accessTargets(people) : [];
  c.set('inventoryUser', { rights, plants, identifier: user.identifier, team: [user, ...team].map(u => u.identifier),
    company_code: user.role === 'admin' ? ALL_COMPANIES : user.company_code });
  requireRight(c, 'view');
  await next();
});

function requireRight(c: Context<AppEnv>, right: Right) {
  if (!c.get('inventoryUser').rights.includes(right)) {
    throw new ApiError(403, right === 'view' ? 'forbidden' : 'permission_denied', 'Bạn không có quyền thực hiện chức năng này.');
  }
}

function inScope(c: Context<AppEnv>, p: { company_code: string; plant: string }) {
  const { company_code, plants } = c.get('inventoryUser');
  return (company_code === ALL_COMPANIES || p.company_code === company_code)
    && (!plants || plants.includes(p.company_code + ':' + p.plant));
}

const seesAll = (c: Context<AppEnv>) => c.get('inventoryUser').rights.includes('view_all');

/** Without view_all a user only sees what they, or the people assigned to them, manage or use. */
function visibleBook(c: Context<AppEnv>, values: SheetCell[][]): SheetCell[][] {
  if (seesAll(c) || !values.length) return values;
  return [values[0]!, ...values.slice(1).filter(belongsTo(values[0]!, c.get('inventoryUser').team))];
}

/** `scans` also keeps the rows the user counted: the scanner lists them and can mark them deleted. */
function visibleRecords(c: Context<AppEnv>, rows: LedgerRow[], book: SheetCell[][], scans = false): LedgerRow[] {
  if (seesAll(c)) return rows;
  const me = c.get('inventoryUser').identifier.toLowerCase();
  const own = new Set(visibleBook(c, book).slice(1).map(bookKey));
  return rows.filter(({ cells }) => own.has(bookKey([cells[1] ?? '', '', '', '', cells[4] ?? '']))
    || (scans && cellText(cells[COLUMN.taker]).toLowerCase() === me));
}

const periodParams = z.object({
  plant: z.string().regex(PLANT_PATTERN),
  period: z.string().regex(PERIOD_PATTERN),
});

function readPeriod(c: Context<AppEnv>): { plant: string; period: string } {
  const parsed = periodParams.safeParse({ plant: c.req.param('plant'), period: c.req.param('period') });
  if (!parsed.success) throw new ApiError(400, 'invalid_request', 'The plant or period is not valid.');
  return parsed.data;
}

async function authorizePlant(c: Context<AppEnv>, plant: string): Promise<string> {
  const master = await c.get('db').getMasterData();
  if (!master) throw masterNotFound();
  const company = master.plants.find((entry) => entry.plant === plant)?.company_code ?? null;
  const { company_code } = c.get('inventoryUser');
  if (company_code !== ALL_COMPANIES && company !== company_code) throw plantForbidden();
  if (company === null) throw plantNotFound();
  if (!inScope(c, { company_code: company, plant })) throw plantForbidden();
  return company;
}

inventory.get('/master', async (c) => {
  const master = await c.get('db').getMasterData();
  if (!master) throw masterNotFound();
  const plants = master.plants.filter(p => inScope(c, p));
  const allowed = new Set(plants.map((plant) => plant.plant));
  const departments = master.departments.filter((department) => allowed.has(department.plant));
  return c.json({ rights: c.get('inventoryUser').rights, plants, statuses: master.statuses, departments }, 200, { 'Cache-Control': 'no-store' });
});

/** The people this account may hand assets to. */
inventory.get('/people', async c => {
  const { rights, team } = c.get('inventoryUser');
  if (!rights.some(r => r === 'transfer' || r === 'create' || r === 'update')) requireRight(c, 'transfer');
  const db = c.get('db');
  const master = await db.getMasterData();
  const companies = new Set(master?.plants.filter(p => inScope(c, p)).map(p => p.company_code));
  const own = new Set(team.map(code => code.toLowerCase()));
  const people: { identifier: string; name: string; company_code: string }[] = [];
  for (let offset = 0; ; offset += 200) {
    const { users, total } = await db.listUsers({ status: 'active', limit: 200, offset }, Date.now());
    for (const { identifier, name, company_code, role } of users) {
      if (seesAll(c) ? role !== 'admin' && (company_code === ALL_COMPANIES || companies.has(company_code)) : own.has(identifier.toLowerCase())) {
        people.push({ identifier, name, company_code });
      }
    }
    if (!users.length || offset + users.length >= total) break;
  }
  people.sort((a, b) => a.identifier.localeCompare(b.identifier));
  return c.json({ people }, 200, { 'Cache-Control': 'no-store' });
});

function toYearMonth(period: string): number {
  if (period.length !== 4) return 0;
  const mm = Number(period.slice(0, 2));
  const yy = Number(period.slice(2));
  if (!Number.isFinite(mm) || !Number.isFinite(yy)) return 0;
  return (2000 + yy) * 100 + mm;
}

function formatPeriodText(period: string): string {
  return `${period.slice(0, 2)}/20${period.slice(2)}`;
}

inventory.get('/periods', async (c) => {
  const db = c.get('db');
  const master = await db.getMasterData();
  if (!master) return c.json({ rights: c.get('inventoryUser').rights, periods: [], companies: [] }, 200, { 'Cache-Control': 'no-store' });

  const filteredPlants = master.plants.filter(
    p => inScope(c, p),
  );
  const allowedPlants = new Map(filteredPlants.map((p) => [p.plant, p]));

  type CompanyEntry = {
    company_code: string;
    company_name: string;
    plants: { plant: string; plant_name: string }[];
  };
  const companyMap = new Map<string, CompanyEntry>();
  for (const p of filteredPlants) {
    let company = companyMap.get(p.company_code);
    if (!company) {
      company = { company_code: p.company_code, company_name: p.company_name, plants: [] };
      companyMap.set(p.company_code, company);
    }
    if (!company.plants.some((item) => item.plant === p.plant)) {
      company.plants.push({ plant: p.plant, plant_name: p.plant_name });
    }
  }
  const companies = [...companyMap.values()]
    .map((company) => ({
      ...company,
      plants: [...company.plants].sort((a, b) => a.plant.localeCompare(b.plant)),
    }))
    .sort((a, b) => a.company_code.localeCompare(b.company_code));

  const [books, reports] = await Promise.all([db.listBooks(), db.listReportSummaries()]);

  type PeriodEntry = {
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
  };

  const merged = new Map<string, PeriodEntry>();
  const ensure = (plant: string, period: string): PeriodEntry | null => {
    const info = allowedPlants.get(plant);
    if (!info) return null;
    const key = `${plant}-${period}`;
    let entry = merged.get(key);
    if (!entry) {
      entry = {
        plant,
        plant_name: info.plant_name,
        company_code: info.company_code,
        company_name: info.company_name,
        period,
        book_rows: 0,
        counted_rows: 0,
        active_counted_rows: 0,
        deleted_rows: 0,
        book_updated_at: null,
        last_counted_at: null,
      };
      merged.set(key, entry);
    }
    return entry;
  };

  const hidden = new Set(books.filter(b => b.archived).map(b => b.plant + '-' + b.period));
  for (const b of books) {
    if (b.archived) continue;
    const entry = ensure(b.plant, b.period);
    if (!entry) continue;
    entry.book_rows = b.row_count;
    entry.book_updated_at = b.updated_at;
  }
  for (const r of reports) {
    if (hidden.has(r.plant + '-' + r.period)) continue;
    const entry = ensure(r.plant, r.period);
    if (!entry) continue;
    entry.counted_rows = r.rows;
    entry.active_counted_rows = r.active_rows;
    entry.deleted_rows = r.deleted_rows;
    entry.last_counted_at = r.last_received_at;
  }

  if (!seesAll(c)) {
    // shortcut: reads every book in scope per request, store holders in a table if plants grow past a few dozen periods
    await Promise.all([...merged].map(async ([key, entry]) => {
      const book = (await db.getBook(entry.plant, entry.period))?.values ?? [];
      const own = visibleBook(c, book).slice(1).filter(row => !isArchived(row));
      if (!own.length) return merged.delete(key);
      const rows = visibleRecords(c, await db.listInventoryRows(entry.plant, entry.period), book);
      entry.book_rows = own.length;
      entry.counted_rows = rows.length;
      entry.deleted_rows = rows.filter(row => row.deleted).length;
      entry.active_counted_rows = rows.length - entry.deleted_rows;
      entry.last_counted_at = rows.length ? Math.max(...rows.map(row => row.received_at)) : null;
    }));
  }

  const periods = [...merged.values()].sort(
    (a, b) => toYearMonth(b.period) - toYearMonth(a.period) || a.plant.localeCompare(b.plant),
  );
  return c.json({ rights: c.get('inventoryUser').rights, periods, companies }, 200, { 'Cache-Control': 'no-store' });
});

inventory.get('/media', async (c) => {
  const db = c.get('db');
  const rows = await db.listAssetMedia();
  const codes = new Set<string>();
  if (rows.length) {
    const master = await db.getMasterData();
    const allowed = new Set(master?.plants.filter(p => inScope(c, p)).map(p => p.plant));
    const books = (await db.listBooks()).filter(b => !b.archived && allowed.has(b.plant));
    for (const book of await Promise.all(books.map(b => db.getBook(b.plant, b.period)))) {
      for (const row of visibleBook(c, book?.values ?? []).slice(1)) if (!isArchived(row)) codes.add(cellText(row[4]));
    }
  }
  const media: Record<string, { image_url: string; caption: string | null }> = {};
  for (const row of rows) {
    if (codes.has(row.asset_code)) media[row.asset_code] = { image_url: row.image_url, caption: row.caption };
  }
  return c.json({ media }, 200, { 'Cache-Control': 'no-store' });
});

const exportQuerySchema = z.object({
  scope: z.enum(['period', 'quarter', 'year', 'range']),
  company_code: z.string().trim().min(1).max(32).default('ALL'),
  plant: z.union([z.literal('ALL'), z.string().regex(PLANT_PATTERN)]).default('ALL'),
  period: z.string().regex(PERIOD_PATTERN).optional(),
  from_period: z.string().regex(PERIOD_PATTERN).optional(),
  to_period: z.string().regex(PERIOD_PATTERN).optional(),
  quarter: z.coerce.number().int().min(1).max(4).optional(),
  year: z.coerce.number().int().min(2000).max(2099).optional(),
  include_deleted: z.enum(['true', 'false']).default('true'),
});

inventory.post('/print', async c => {
  const input = await readJson(c, z.object({
    type: z.enum(['print', 'export']), plants: z.array(z.string().regex(PLANT_PATTERN)).min(1),
  }));
  requireRight(c, input.type);
  const master = await c.get('db').getMasterData();
  const allowed = new Set(master?.plants.filter(p => inScope(c, p)).map(p => p.plant));
  if (input.plants.some(p => !allowed.has(p))) throw plantForbidden();
  return c.json({ ok: true });
});

inventory.get('/export', async (c) => {
  requireRight(c, 'export');
  const query = readQuery(c, exportQuerySchema);
  const db = c.get('db');
  const { company_code } = c.get('inventoryUser');
  const master = await db.getMasterData();
  if (!master) throw masterNotFound();

  const allowedPlantsList = master.plants.filter(
    p => inScope(c, p),
  );
  const allowedPlants = new Map(allowedPlantsList.map((p) => [p.plant, p]));

  if (query.company_code !== 'ALL' && company_code !== ALL_COMPANIES && query.company_code !== company_code) {
    throw plantForbidden();
  }

  const scopedPlantsList =
    query.company_code === 'ALL'
      ? allowedPlantsList
      : allowedPlantsList.filter((p) => p.company_code === query.company_code);
  const scopedPlants = new Map(scopedPlantsList.map((p) => [p.plant, p]));

  if (query.plant !== 'ALL') {
    const existsInMaster = master.plants.find((p) => p.plant === query.plant);
    if (!existsInMaster) throw plantNotFound();
    if (!allowedPlants.has(query.plant)) throw plantForbidden();
    if (!scopedPlants.has(query.plant)) {
      throw new ApiError(400, 'invalid_request', 'The plant does not belong to the requested company.');
    }
  }

  let matchesPeriod: (p: string) => boolean;
  let title: string;
  let scopeLabel: string;
  let filename: string;
  const companyName =
    query.company_code !== 'ALL'
      ? (scopedPlantsList[0]?.company_name ??
        master.plants.find((p) => p.company_code === query.company_code)?.company_name ??
        query.company_code)
      : '';
  const plantLabel =
    query.plant !== 'ALL'
      ? query.plant
      : query.company_code !== 'ALL'
        ? `CTY-${query.company_code}`
        : 'ALL';
  const plantScopeText =
    query.plant !== 'ALL'
      ? `Plant ${query.plant} (${scopedPlants.get(query.plant)?.plant_name ?? ''})`
      : query.company_code !== 'ALL'
        ? `Công ty ${query.company_code} (${companyName}) — Tất cả nhà máy`
        : 'Tất cả nhà máy';

  if (query.scope === 'period') {
    if (!query.period) throw new ApiError(400, 'invalid_request', 'Missing period (MMYY).');
    const target = query.period;
    matchesPeriod = (p) => p === target;
    const periodText = formatPeriodText(target);
    title = `BÁO CÁO KIỂM KÊ TÀI SẢN — KỲ ${periodText}`;
    scopeLabel = `${plantScopeText} · Kỳ ${periodText}`;
    filename = `BaoCao-KKTS-${plantLabel}-${target}.xlsx`;
  } else if (query.scope === 'quarter') {
    if (!query.quarter || !query.year) throw new ApiError(400, 'invalid_request', 'Missing quarter or year.');
    const yy = String(query.year).slice(-2);
    const startMonth = (query.quarter - 1) * 3 + 1;
    const targetPeriods = new Set([0, 1, 2].map((i) => `${String(startMonth + i).padStart(2, '0')}${yy}`));
    matchesPeriod = (p) => targetPeriods.has(p);
    title = `BÁO CÁO KIỂM KÊ TÀI SẢN — QUÝ ${query.quarter}/${query.year}`;
    scopeLabel = `${plantScopeText} · Quý ${query.quarter}/${query.year}`;
    filename = `BaoCao-KKTS-${plantLabel}-Q${query.quarter}-${query.year}.xlsx`;
  } else if (query.scope === 'range') {
    if (!query.from_period || !query.to_period) {
      throw new ApiError(400, 'invalid_request', 'Missing from_period or to_period (MMYY).');
    }
    const fromYm = toYearMonth(query.from_period);
    const toYm = toYearMonth(query.to_period);
    if (fromYm > toYm) {
      throw new ApiError(400, 'invalid_request', 'from_period must be before or equal to to_period.');
    }
    matchesPeriod = (p) => {
      const ym = toYearMonth(p);
      return ym >= fromYm && ym <= toYm;
    };
    const fromText = formatPeriodText(query.from_period);
    const toText = formatPeriodText(query.to_period);
    title = `BÁO CÁO KIỂM KÊ TÀI SẢN — TỪ ${fromText} ĐẾN ${toText}`;
    scopeLabel = `${plantScopeText} · Từ ${fromText} đến ${toText}`;
    filename = `BaoCao-KKTS-${plantLabel}-${query.from_period}-${query.to_period}.xlsx`;
  } else {
    if (!query.year) throw new ApiError(400, 'invalid_request', 'Missing year.');
    const yy = String(query.year).slice(-2);
    const targetPeriods = new Set(Array.from({ length: 12 }, (_, i) => `${String(i + 1).padStart(2, '0')}${yy}`));
    matchesPeriod = (p) => targetPeriods.has(p);
    title = `BÁO CÁO KIỂM KÊ TÀI SẢN — NĂM ${query.year}`;
    scopeLabel = `${plantScopeText} · Năm ${query.year}`;
    filename = `BaoCao-KKTS-${plantLabel}-Nam-${query.year}.xlsx`;
  }

  const [reports, books] = await Promise.all([db.listReportSummaries(), db.listBooks()]);
  const scopes = new Map([...reports, ...books].map(s => [`${s.plant}-${s.period}`, s]));
  for (const b of books) if (b.archived) scopes.delete(`${b.plant}-${b.period}`);
  const matching = [...scopes.values()].filter(
    (s) =>
      matchesPeriod(s.period) &&
      scopedPlants.has(s.plant) &&
      (query.plant === 'ALL' || s.plant === query.plant),
  );

  const sections: ScopedReportSection[] = [];
  for (const s of matching) {
    const [rows, book] = await Promise.all([db.listInventoryRows(s.plant, s.period), db.getBook(s.plant, s.period)]);
    if (book && isArchived(book.values[0]!)) continue;
    sections.push({
      plant: s.plant,
      plantName: scopedPlants.get(s.plant)?.plant_name ?? s.plant,
      period: s.period,
      book: visibleBook(c, book?.values ?? []).slice(1),
      rows: visibleRecords(c, rows, book?.values ?? []),
    });
  }

  const buffer = await buildScopedReportWorkbook({
    title,
    scopeLabel,
    sections,
    includeDeleted: query.include_deleted !== 'false',
  });

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(buffer.byteLength),
      'Cache-Control': 'no-store',
    },
  });
});

inventory.get('/:plant/:period/data', async (c) => {
  const { plant, period } = readPeriod(c);
  await authorizePlant(c, plant);

  const book = await c.get('db').getBook(plant, period);
  if (!book || isArchived(book.values[0]!)) {
    return c.json(
      { created: true, file: periodFileNames(plant, period).data, values: [] },
      200,
      { 'Cache-Control': 'no-store' },
    );
  }

  const fresh = c.req.query('fresh') === 'true';
  // A filtered copy has its own tag: a device holding the full book must not get a 304 for it.
  const etag = seesAll(c) ? book.etag
    : `"${book.etag.replaceAll('"', '')}-${sha256Hex('v2|' + c.get('inventoryUser').team.join('|').toLowerCase()).slice(0, 8)}"`;
  const held = fresh ? undefined : c.req.header('If-None-Match');
  if (held && held === etag) {
    return c.body(null, 304, { ETag: etag, 'Cache-Control': 'no-store' });
  }
  const visible = visibleBook(c, book.values);
  const values = visible.filter(row => !isArchived(row));
  const portal = c.req.query('portal') === '1' ? {
    version: book.updated_at,
    archived: visible.filter(isArchived).map(row => [cellText(row[0]), cellText(row[4])]),
  } : {};
  return c.json({ values, ...portal }, 200, { ...SHEET_HEADERS, ETag: etag });
});

const recordsQuery = z.object({ layout: z.enum(['1', '2']).optional(), portal: z.literal('1').optional() });

const statusCode = (cell: unknown) => cellText(cell).split('-')[0]!.trim().padStart(2, '0');

/** The cell to write for a requested person; undefined keeps the current one. */
async function personCell(c: Context<AppEnv>, company: string, wanted: string | undefined, current: string) {
  if (wanted === undefined || personCode(wanted) === personCode(current)) return undefined;
  return wanted ? assignee(c, company, wanted) : clearPerson(c);
}

function clearPerson(c: Context<AppEnv>) {
  if (!seesAll(c)) throw new ApiError(403, 'permission_denied', 'Bạn không có quyền bỏ người đứng tên.');
  return '';
}

/** Without view_all, assets can only be handed to oneself or to the people one manages. */
async function assignee(c: Context<AppEnv>, company: string, wanted: string) {
  if (!seesAll(c) && !c.get('inventoryUser').team.some(code => code.toLowerCase() === wanted.toLowerCase())) {
    throw new ApiError(403, 'permission_denied', 'Bạn chỉ được giao tài sản cho người mình quản lý.');
  }
  const user = await c.get('db').findUserByIdentifier(wanted);
  if (!user || user.disabled_at !== null || (user.company_code !== ALL_COMPANIES && user.company_code !== company)) {
    throw new ApiError(400, 'invalid_holder', `Không có tài khoản ${wanted} đang hoạt động trong công ty này.`);
  }
  return `${user.identifier} - ${user.name}`;
}

inventory.post('/:plant/:period/assets', async c => {
  const { plant, period } = readPeriod(c);
  const company = await authorizePlant(c, plant);
  const input = await readJson(c, assetChange);
  requireRight(c, input.operation);
  const db = c.get('db');
  const book = await db.getBook(plant, period);
  if (!book || isArchived(book.values[0]!) || book.updated_at !== input.version) throw bookConflict();
  const now = Math.max(Date.now(), book.updated_at + 1);
  const values = [...book.values];
  const normalized = (v: unknown) => cellText(v).replace(/\s+/g, ' ');
  const matches = values.filter((row, i) => i > 0 &&
    normalized(row[0]) === normalized(input.document) && normalized(row[4]) === normalized(input.assetCode));
  const previous = matches[0];
  if (input.operation === 'create') {
    if (previous) throw new ApiError(409, 'duplicate_asset', 'Mã đã tồn tại hoặc đã đánh dấu xóa trên chứng từ.');
    if (values.length >= 20_000) throw new ApiError(409, 'book_full', 'Sổ đã đạt giới hạn dòng.');
  } else if (matches.length !== 1 || !previous || isArchived(previous) || visibleBook(c, [book.values[0]!, previous]).length < 2) {
    throw new ApiError(409, 'asset_not_unique', 'Không tìm thấy một dòng sổ duy nhất còn hiệu lực.');
  }

  const { identifier } = c.get('inventoryUser');
  let next: SheetCell[];
  let holder: string | undefined;
  let usedBy: string | undefined;
  if (input.operation === 'archive') {
    next = markArchived(previous!, now, identifier);
  } else if (input.operation === 'repair') {
    const status = (await db.getMasterData())?.statuses.find(s => s.code === input.statusCode);
    if (!status || !isRepairStatus(status.name)) {
      throw new ApiError(400, 'invalid_status', 'Chỉ chọn trạng thái đang sử dụng, sửa chữa hoặc hủy phế.');
    }
    if (isScrapped(previous![8])) throw new ApiError(409, 'asset_scrapped', 'Thiết bị đã hủy phế, không thể cập nhật sửa chữa.');
    next = Array.from({ length: Math.max(9, previous!.length) }, (_, i) => previous![i] ?? '');
    next[8] = `${status.code} - ${status.name}`;
  } else {
    holder = await personCell(c, company, input.holder ?? (previous || seesAll(c) ? undefined : identifier), getNamed(book.values, previous, HOLDER_TITLE));
    usedBy = await personCell(c, company, input.usedBy, getNamed(book.values, previous, USER_TITLE));
    const master = await db.getMasterData();
    const dept = master?.departments.find(d => d.plant === plant && d.code === input.departmentCode);
    const status = master?.statuses.find(s => s.code === input.statusCode);
    const sameDept = previous && cellText(previous[2]) === input.departmentCode;
    if ((!dept && !sameDept) || !status) throw new ApiError(400, 'invalid_master', 'Bộ phận hoặc trạng thái không thuộc danh mục.');
    next = [previous?.[0] ?? normalized(input.document), period, input.departmentCode, dept?.name ?? cellText(previous?.[3]),
      previous?.[4] ?? normalized(input.assetCode), input.assetName, input.unit, input.quantity,
      `${status.code} - ${status.name}`, ...(previous?.slice(9) ?? [])];
  }
  const index = previous ? values.indexOf(previous) : values.length;
  values[index] = next;
  if (holder !== undefined) setNamed(values, index, HOLDER_TITLE, holder);
  if (usedBy !== undefined) setNamed(values, index, USER_TITLE, usedBy);
  // Lets the portal show this status over an older scan of the same period.
  if (input.operation === 'repair' ||
    (input.operation === 'update' && statusCode(next[8]) !== statusCode(previous?.[8]))) {
    setNamed(values, index, STATUS_AT_TITLE, vietnamStamp(now));
  }
  await commitBookChange(db, book, values, c.get('auth').sub, now, {
    action: `asset.${input.operation}`, targetType: 'asset', targetId: input.assetCode,
    detail: { identifier: input.assetCode, document: input.document, before: previous?.slice(0, 9) ?? null,
      after: input.operation === 'archive' ? 'Đã đánh dấu xóa' : next.slice(0, 9),
      ...(holder !== undefined && { holder_before: getNamed(book.values, previous, HOLDER_TITLE), holder }),
      ...(usedBy !== undefined && { used_by_before: getNamed(book.values, previous, USER_TITLE), used_by: usedBy }) },
  });
  return c.json({ ok: true, version: now });
});

const historyQuery = z.object({ document: z.string().min(1).max(64), code: z.string().min(1).max(64) });

/** Every change of manager or user of one asset, in all periods of the plant. */
inventory.get('/:plant/:period/history', async c => {
  const { plant, period } = readPeriod(c);
  await authorizePlant(c, plant);
  const { document, code } = readQuery(c, historyQuery);
  const db = c.get('db');
  const book = await db.getBook(plant, period);
  const wanted = bookKey([document, '', '', '', code]);
  if (!book || isArchived(book.values[0]!)
    || !visibleBook(c, book.values).slice(1).some(row => !isArchived(row) && bookKey(row) === wanted)) {
    throw new ApiError(404, 'not_found', 'Không tìm thấy tài sản này.');
  }
  const entries = (await db.listHandovers(plant, code)).map(({ id, action, detail, created_at, actor_identifier, actor_name }) => {
    const { holder, holder_before, used_by, used_by_before } = detail as Record<string, string | undefined>;
    const single = (role: string, before?: string, after?: string) => after === undefined ? []
      : [{ document: String(detail?.document ?? ''), role, before: before || 'chưa giao', after: after || 'chưa giao' }];
    const changes = Array.isArray(detail?.moves)
      ? detail.moves.flatMap(text => parseMove(String(text), code) ?? [])
      : [...single('người quản lý', holder_before, holder), ...single('người sử dụng', used_by_before, used_by)];
    return { id, action, at: created_at, by: [actor_identifier, actor_name].filter(Boolean).join(' - '),
      period: String(detail?.period ?? ''), changes };
  }).filter(entry => entry.changes.length);
  return c.json({ entries }, 200, { 'Cache-Control': 'no-store' });
});

/** Moves the chosen assets to another manager, another user of the device, or both. All or nothing. */
inventory.post('/:plant/:period/transfer', async c => {
  const { plant, period } = readPeriod(c);
  const company = await authorizePlant(c, plant);
  requireRight(c, 'transfer');
  const input = await readJson(c, assetTransfer);
  const db = c.get('db');
  const book = await db.getBook(plant, period);
  if (!book || isArchived(book.values[0]!) || book.updated_at !== input.version) throw bookConflict();
  const people: [string, string][] = [];
  if (input.holder) people.push([HOLDER_TITLE, await assignee(c, company, input.holder)]);
  if (input.usedBy) people.push([USER_TITLE, await assignee(c, company, input.usedBy)]);

  const found = new Map<string, number[]>();
  const visible = new Set(visibleBook(c, book.values));
  book.values.forEach((row, i) => {
    if (i && !isArchived(row) && visible.has(row)) found.set(bookKey(row), [...found.get(bookKey(row)) ?? [], i]);
  });
  const values = [...book.values];
  const moves: string[] = [];
  const codes = new Set<string>();
  for (const { document, assetCode } of input.assets) {
    const [index, ...copies] = found.get(bookKey([document, '', '', '', assetCode])) ?? [];
    if (index === undefined || copies.length) {
      throw new ApiError(409, 'asset_not_unique', `Không tìm thấy một dòng sổ duy nhất còn hiệu lực của ${assetCode}.`);
    }
    for (const [title, person] of people) {
      const before = getNamed(values, values[index], title);
      if (personCode(before) === personCode(person)) continue;
      setNamed(values, index, title, person);
      moves.push(moveText(assetCode, document, title, before, person));
      codes.add(assetCode);
    }
  }
  if (!moves.length) throw new ApiError(400, 'nothing_to_transfer', 'Các tài sản đã chọn đang thuộc người này.');
  const now = Math.max(Date.now(), book.updated_at + 1);
  await commitBookChange(db, book, values, c.get('auth').sub, now, {
    action: 'asset.transfer', targetType: 'asset', targetId: [...codes][0]!,
    detail: { identifier: [...codes].join(', '), moves },
  });
  return c.json({ ok: true, version: now, moved: codes.size });
});

async function scopedRows(c: Context<AppEnv>, plant: string, period: string, scans: boolean) {
  const db = c.get('db');
  const rows = await db.listInventoryRows(plant, period);
  return seesAll(c) ? rows : visibleRecords(c, rows, (await db.getBook(plant, period))?.values ?? [], scans);
}

/** A device with a filtered book reports 0 for someone else's asset: take the quantity from the book. */
async function withBookQuantity(c: Context<AppEnv>, plant: string, period: string, records: InventoryRecord[]) {
  if (seesAll(c)) return records;
  const book = (await c.get('db').getBook(plant, period))?.values ?? [];
  const known = new Map(book.slice(1).filter(row => !isArchived(row)).map(row => [bookKey(row), row[7]]));
  return records.map(record => {
    const quantity = known.get(bookKey([record.document, '', '', '', record.asset_code]));
    return quantity === undefined ? record
      : { ...record, book_quantity: Number(cellText(quantity).replace(',', '.')) };
  });
}

inventory.get('/:plant/:period/records', async (c) => {
  const { plant, period } = readPeriod(c);
  await authorizePlant(c, plant);
  const { layout, portal } = readQuery(c, recordsQuery);
  const rows = await scopedRows(c, plant, period, !portal);
  const payload = formatReportPayload(rows, layout === '2' ? 'v2' : 'legacy');
  return c.json(payload, 200, SHEET_HEADERS);
});

inventory.post('/:plant/:period/records/:transaction/delete-mark', async (c) => {
  requireRight(c, 'count');
  const receivedAt = Date.now();
  const { plant, period } = readPeriod(c);
  const transaction = c.req.param('transaction');
  if (!TRANSACTION_ID_PATTERN.test(transaction)) {
    throw new ApiError(400, 'invalid_request', 'The transaction id is not valid.');
  }
  const { device } = await readJson(c, deleteMarkBodySchema);
  await authorizePlant(c, plant);
  if (!seesAll(c) && !(await scopedRows(c, plant, period, true)).some(row => row.transaction_id === transaction)) {
    throw new ApiError(404, 'record_not_found', 'The report has no row with this transaction id.');
  }

  const status = await c.get('db').markRowDeleted({
    plant,
    period,
    transaction_id: transaction,
    user: c.get('inventoryUser').identifier,
    device,
    receivedAt,
  });
  if (status === 'not_found') {
    throw new ApiError(404, 'record_not_found', 'The report has no row with this transaction id.');
  }
  return c.json({ status });
});

const queueReportSchema = z
  .object({
    total: z.number().int().min(0).max(1_000_000),
    rejected: z.number().int().min(0),
    items: z
      .array(
        periodParams.extend({
          error: z.enum(['invalid_request', 'duplicate_in_batch']).nullable(),
          record: z.record(z.string(), z.unknown()),
        }),
      )
      .max(RECORDS_PER_BATCH_MAX),
  })
  .refine(
    ({ total, rejected, items }) =>
      rejected <= total &&
      items.length === Math.min(total, RECORDS_PER_BATCH_MAX) &&
      items.filter((item) => item.error !== null).length === Math.min(rejected, RECORDS_PER_BATCH_MAX),
  );

inventory.post('/queue-report', async (c) => {
  const { total, rejected, items } = await readJson(c, queueReportSchema);
  const { sid, sub } = c.get('auth');
  const db = c.get('db');
  const now = Date.now();

  const session = await db.findSessionById(sid);
  if (!session || session.user_id !== sub || session.revoked_at !== null || session.expires_at <= now) {
    throw sessionInvalid();
  }

  const body = { records: items.map((item) => item.record) };
  const parsed = recordsBodySchema.safeParse(body);
  const validation = parsed.success
    ? undefined
    : new ApiError(
        400,
        'invalid_request',
        'Queue snapshot',
        parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      );
  const { trace } = transactionTrace(body, validation);
  const records = trace.records.map(({ values, issues }, i) => {
    const { plant, period, error } = items[i]!;
    return { values, issues, plant, period, error, result: error ? 'device_rejected' : 'pending' };
  });

  await db.updateSessionPendingRows(sid, total, now);
  await db.writeAudit({
    actorUserId: sub,
    action: 'inventory.queue_report',
    targetType: 'session',
    targetId: sid,
    detail: {
      identifier: c.get('inventoryUser').identifier,
      device_name: session.device_name,
      rows: total,
      rejected,
      waiting: total - rejected,
      has_trace: total > 0,
      ...(total ? { trace: { issues: [], records } } : {}),
    },
    now,
  });
  return c.json({ received: true });
});

async function logAttempt(
  c: Context<AppEnv>,
  plant: string,
  period: string,
  raw: unknown,
  error?: unknown,
  results?: { status: string }[],
): Promise<void> {
  try {
    const { rows, trace } = transactionTrace(raw, error, results);
    const code = error instanceof ApiError ? error.code : 'internal';
    const status = error instanceof ApiError ? error.status : 500;
    await c.get('db').writeAudit({
      actorUserId: c.get('auth').sub,
      action: results ? 'inventory.write_accepted' : 'inventory.write_failed',
      targetType: 'report',
      targetId: `${plant}-${period}`,
      detail: {
        identifier: c.get('inventoryUser').identifier,
        plant,
        period,
        rows,
        ...(results ? { status: 200 } : { code, status }),
        has_trace: true,
        trace,
      },
      now: Date.now(),
    });
  } catch {
    console.warn('Inventory audit unavailable');
  }
}

inventory.post('/:plant/:period/records', async (c) => {
  requireRight(c, 'count');
  const receivedAt = Date.now();
  const { plant, period } = readPeriod(c);
  let raw: unknown;
  try {
    const body = await readJson(c, recordsBodySchema, (input) => {
      raw = input;
    });
    const seen = new Set<string>();
    for (const record of body.records) {
      if (seen.has(record.transaction_id)) {
        throw new ApiError(400, 'duplicate_in_batch', 'Two records in the batch share a transaction id.');
      }
      seen.add(record.transaction_id);
    }
    await authorizePlant(c, plant);

    const results = await c.get('db').insertInventoryRows({
      plant,
      period,
      taker: c.get('inventoryUser').identifier,
      receivedAt,
      records: await withBookQuantity(c, plant, period, body.records),
    });
    await logAttempt(c, plant, period, raw, undefined, results);
    return c.json({ results, file_created: false });
  } catch (error) {
    await logAttempt(c, plant, period, raw, error);
    throw error;
  }
});

export default inventory;
