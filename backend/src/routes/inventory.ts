import { accessFor, accessPolicy, type Right } from '../lib/access';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { buildScopedReportWorkbook, type ScopedReportSection } from '../inventory/export-excel';
import { assetChange, bookConflict, commitBookChange, isArchived, markArchived, type SheetCell } from '../inventory/books';
import { cellText, PERIOD_PATTERN, PLANT_PATTERN, periodFileNames } from '../inventory/files';
import { formatReportPayload } from '../inventory/ledger';
import { masterNotFound, plantForbidden, plantNotFound } from '../inventory/master';
import {
  RECORDS_PER_BATCH_MAX,
  TRANSACTION_ID_PATTERN,
  deleteMarkBodySchema,
  recordsBodySchema,
} from '../inventory/records';
import { transactionTrace } from '../inventory/transaction-trace';
import { ApiError, readJson, readQuery, sessionInvalid } from '../lib/http';
import { ALL_COMPANIES } from '../lib/validation';
import type { AppEnv } from '../types';

const inventory = new Hono<AppEnv>();

const SHEET_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

inventory.use('*', async (c, next) => {
  const user = await c.get('db').findUserById(c.get('auth').sub);
  if (!user || user.disabled_at !== null || user.deleted_at !== null) throw sessionInvalid();
  const { rights, plants } = accessFor(user, await accessPolicy(c.get('db')));
  c.set('inventoryUser', { rights, plants, identifier: user.identifier, company_code: user.company_code });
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
    for (const b of await db.listBooks()) {
      if (b.archived || !allowed.has(b.plant)) continue;
      const book = await db.getBook(b.plant, b.period);
      for (const row of book?.values.slice(1) ?? []) if (!isArchived(row)) codes.add(cellText(row[4]));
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
      book: book?.values.slice(1) ?? [],
      rows,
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
  const held = fresh ? undefined : c.req.header('If-None-Match');
  if (held && held === book.etag) {
    return c.body(null, 304, { ETag: book.etag, 'Cache-Control': 'no-store' });
  }
  const values = book.values.filter(row => !isArchived(row));
  const portal = c.req.query('portal') === '1' ? {
    version: book.updated_at,
    archived: book.values.filter(isArchived).map(row => [cellText(row[0]), cellText(row[4])]),
  } : {};
  return c.json({ values, ...portal }, 200, { ...SHEET_HEADERS, ETag: book.etag });
});

const recordsQuery = z.object({ layout: z.enum(['1', '2']).optional() });

inventory.post('/:plant/:period/assets', async c => {
  const { plant, period } = readPeriod(c);
  await authorizePlant(c, plant);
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
  } else if (matches.length !== 1 || !previous || isArchived(previous)) {
    throw new ApiError(409, 'asset_not_unique', 'Không tìm thấy một dòng sổ duy nhất còn hiệu lực.');
  }

  let next: SheetCell[];
  if (input.operation === 'archive') {
    next = markArchived(previous!, now, c.get('inventoryUser').identifier);
  } else {
    const master = await db.getMasterData();
    const dept = master?.departments.find(d => d.plant === plant && d.code === input.departmentCode);
    const status = master?.statuses.find(s => s.code === input.statusCode);
    const sameDept = previous && cellText(previous[2]) === input.departmentCode;
    if ((!dept && !sameDept) || !status) throw new ApiError(400, 'invalid_master', 'Bộ phận hoặc trạng thái không thuộc danh mục.');
    next = [previous?.[0] ?? normalized(input.document), period, input.departmentCode, dept?.name ?? cellText(previous?.[3]),
      previous?.[4] ?? normalized(input.assetCode), input.assetName, input.unit, input.quantity,
      `${status.code} - ${status.name}`, ...(previous?.slice(9) ?? [])];
  }
  if (previous) values[values.indexOf(previous)] = next;
  else values.push(next);
  await commitBookChange(db, book, values, c.get('auth').sub, now, {
    action: `asset.${input.operation}`, targetType: 'asset', targetId: input.assetCode,
    detail: { identifier: input.assetCode, document: input.document, before: previous?.slice(0, 9) ?? null,
      after: input.operation === 'archive' ? 'Đã đánh dấu xóa' : next.slice(0, 9) },
  });
  return c.json({ ok: true, version: now });
});

inventory.get('/:plant/:period/records', async (c) => {
  const { plant, period } = readPeriod(c);
  await authorizePlant(c, plant);
  const { layout } = readQuery(c, recordsQuery);
  const rows = await c.get('db').listInventoryRows(plant, period);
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
      records: body.records,
    });
    await logAttempt(c, plant, period, raw, undefined, results);
    return c.json({ results, file_created: false });
  } catch (error) {
    await logAttempt(c, plant, period, raw, error);
    throw error;
  }
});

export default inventory;
