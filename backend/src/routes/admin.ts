import { Hono } from 'hono';
import { z } from 'zod';
import { requireAdmin } from '../auth/middleware';
import { bookConflict, bookKey, bookUploadSchema, carryPeople, personMoves, commitBookChange, isArchived, markArchived, unmark, validateBookValues } from '../inventory/books';
import { buildReportWorkbook } from '../inventory/export-excel';
import { cellText, PERIOD_PATTERN, PLANT_PATTERN, periodFileNames } from '../inventory/files';
import { ApiError, readJson, readQuery } from '../lib/http';
import { hashPassword } from '../lib/password';
import {
  ALL_COMPANIES,
  companyCodeSchema,
  identifierSchema,
  nameSchema,
  passwordSchema,
  roleSchema,
  uuidSchema,
} from '../lib/validation';
import { type AppEnv, toUserDto } from '../types';
import { masterDataAdmin } from './master-data';
import { releasesAdmin } from './releases';

import { accessPolicy, accessFor, saveAccess } from '../lib/access';

const admin = new Hono<AppEnv>();
admin.use('*', requireAdmin);
admin.get('/access', async c => {
  const { groups, names, revision } = await accessPolicy(c.get('db'));
  return c.json({ groups, names, revision }, 200, { 'Cache-Control': 'no-store' });
});
admin.post('/access', saveAccess);

const lastAdmin = () =>
  new ApiError(409, 'last_admin', 'This is the last active administrator and cannot be demoted, disabled or deleted.');
const userNotFound = () => new ApiError(404, 'not_found', 'User not found.');
const identifierTaken = () => new ApiError(409, 'identifier_taken', 'Another user already has this identifier.');

function userIdParam(value: string): string {
  if (!uuidSchema.safeParse(value).success) throw userNotFound();
  return value;
}

const periodParams = z.object({
  plant: z.string().regex(PLANT_PATTERN),
  period: z.string().regex(PERIOD_PATTERN),
});

function readPeriod(plant: string, period: string) {
  const parsed = periodParams.safeParse({ plant, period });
  if (!parsed.success) throw new ApiError(400, 'invalid_request', 'The plant or period is not valid.');
  return parsed.data;
}

// --- GET /admin/users ------------------------------------------------------------------

const listUsersSchema = z.object({
  q: z.string().trim().max(100).optional(),
  role: roleSchema.optional(),
  status: z.enum(['all', 'active', 'disabled', 'deleted']).default('all'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

admin.get('/users', async (c) => {
  const query = readQuery(c, listUsersSchema);
  const access = await accessPolicy(c.get('db'));
  const { users, total } = await c.get('db').listUsers(query, Date.now());
  return c.json({
    users: users.map((row) => ({ ...toUserDto(row), active_sessions: row.active_sessions,
      access: accessFor(row, access), revision: access.revision })),
    total,
    limit: query.limit,
    offset: query.offset,
  });
});

// --- POST /admin/users -----------------------------------------------------------------

const createUserSchema = z.object({
  identifier: identifierSchema,
  name: nameSchema,
  role: roleSchema.default('user'),
  company_code: companyCodeSchema.default(ALL_COMPANIES),
  password: passwordSchema,
  must_change_password: z.boolean().default(false),
});

admin.post('/users', async (c) => {
  const actor = c.get('auth');
  const body = await readJson(c, createUserSchema);
  const db = c.get('db');
  const now = Date.now();

  const created = await db.createUser({
    identifier: body.identifier,
    name: body.name,
    role: body.role,
    company_code: body.company_code,
    password_hash: hashPassword(body.password),
    must_change_password: body.must_change_password,
    now,
  });
  if (created === 'exists') throw identifierTaken();

  await db.writeAudit({
    actorUserId: actor.sub,
    action: 'user.create',
    targetType: 'user',
    targetId: created.id,
    detail: { identifier: created.identifier, name: created.name, role: created.role, company_code: created.company_code },
    now,
  });
  return c.json({ user: toUserDto(created) }, 201);
});

// --- POST /admin/users/import ----------------------------------------------------------

export const IMPORT_BATCH_MAX = 25;

const importSchema = z.object({
  users: z
    .array(
      z.object({
        identifier: identifierSchema,
        name: nameSchema,
        role: roleSchema.default('user'),
        company_code: companyCodeSchema.optional(),
        password: passwordSchema,
      }),
    )
    .min(1)
    .max(IMPORT_BATCH_MAX),
  update_existing: z.boolean().default(false),
});

type ImportStatus = 'created' | 'updated' | 'unchanged' | 'exists' | 'rejected';

admin.post('/users/import', async (c) => {
  const actor = c.get('auth');
  const body = await readJson(c, importSchema);
  const db = c.get('db');
  const now = Date.now();

  const seen = new Set<string>();
  for (const user of body.users) {
    const key = user.identifier.toLowerCase();
    if (seen.has(key)) {
      throw new ApiError(400, 'duplicate_in_batch', `Identifier "${user.identifier}" appears more than once in the batch.`);
    }
    seen.add(key);
  }

  const results: { identifier: string; status: ImportStatus; reason?: string }[] = [];
  const summary: Record<ImportStatus, number> = { created: 0, updated: 0, unchanged: 0, exists: 0, rejected: 0 };

  for (const user of body.users) {
    const found = await db.findUserByIdentifier(user.identifier);
    if (!found) {
      const created = await db.createUser({
        identifier: user.identifier,
        name: user.name,
        role: user.role,
        company_code: user.company_code ?? ALL_COMPANIES,
        password_hash: hashPassword(user.password),
        must_change_password: false,
        now,
      });
      const status: ImportStatus = created === 'exists' ? 'exists' : 'created';
      results.push({ identifier: user.identifier, status });
      summary[status]++;
    } else if (!body.update_existing) {
      results.push({ identifier: user.identifier, status: 'exists' });
      summary.exists++;
    } else {
      const nextCompany = user.company_code ?? found.company_code;
      if (found.name === user.name && found.role === user.role && nextCompany === found.company_code) {
        results.push({ identifier: user.identifier, status: 'unchanged' });
        summary.unchanged++;
        continue;
      }
      if (found.role === 'admin' && user.role === 'user' && found.disabled_at === null) {
        if ((await db.countOtherActiveAdmins(found.id)) === 0) {
          results.push({ identifier: user.identifier, status: 'rejected', reason: 'last_admin' });
          summary.rejected++;
          continue;
        }
      }
      await db.updateUser(found.id, {
        name: user.name,
        role: user.role,
        company_code: nextCompany,
        updated_at: now,
      });
      results.push({ identifier: user.identifier, status: 'updated' });
      summary.updated++;
    }
  }

  if (summary.created > 0 || summary.updated > 0) {
    await db.writeAudit({
      actorUserId: actor.sub,
      action: 'user.import',
      detail: { ...summary, update_existing: body.update_existing },
      now,
    });
  }

  return c.json({ results, summary });
});

// --- PATCH /admin/users/:id ------------------------------------------------------------

const patchUserSchema = z
  .object({
    name: nameSchema.optional(),
    identifier: identifierSchema.optional(),
    role: roleSchema.optional(),
    company_code: companyCodeSchema.optional(),
    disabled: z.boolean().optional(),
    unlock: z.literal(true).optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'at least one field is required',
  });

admin.patch('/users/:id', async (c) => {
  const actor = c.get('auth');
  const id = userIdParam(c.req.param('id'));
  const body = await readJson(c, patchUserSchema);
  const db = c.get('db');
  const now = Date.now();

  const target = await db.findUserById(id);
  if (!target || target.deleted_at !== null) throw userNotFound();

  const patch: Parameters<typeof db.updateUser>[1] = { updated_at: now };
  const changes: Record<string, unknown> = {};

  if (body.name !== undefined && body.name !== target.name) {
    patch.name = body.name;
    changes.name = body.name;
  }
  if (body.identifier !== undefined && body.identifier !== target.identifier) {
    patch.identifier = body.identifier;
    changes.identifier = body.identifier;
  }
  if (body.role !== undefined && body.role !== target.role) {
    patch.role = body.role;
    changes.role = body.role;
  }
  if (body.company_code !== undefined && body.company_code !== target.company_code) {
    patch.company_code = body.company_code;
    changes.company_code = body.company_code;
  }
  const disabling = body.disabled === true && target.disabled_at === null;
  const enabling = body.disabled === false && target.disabled_at !== null;
  if (disabling) {
    patch.disabled_at = now;
    changes.disabled = true;
  }
  if (enabling) {
    patch.disabled_at = null;
    changes.disabled = false;
  }

  if (Object.keys(changes).length === 0) return c.json({ user: toUserDto(target) });

  const removesActiveAdmin =
    target.role === 'admin' && target.disabled_at === null && (changes.role === 'user' || disabling);
  if (removesActiveAdmin && (await db.countOtherActiveAdmins(id)) === 0) {
    throw lastAdmin();
  }

  const updated = await db.updateUser(id, patch);
  if (updated === 'exists') throw identifierTaken();
  if (!updated) throw userNotFound();

  if (disabling) await db.revokeUserSessions(id, now);
  await db.writeAudit({
    actorUserId: actor.sub,
    action: disabling ? 'user.disable' : enabling ? 'user.enable' : 'user.update',
    targetType: 'user',
    targetId: id,
    detail: { identifier: target.identifier, changes },
    now,
  });

  return c.json({ user: toUserDto(updated) });
});

// --- DELETE /admin/users/:id -----------------------------------------------------------

admin.delete('/users/:id', async (c) => {
  const actor = c.get('auth');
  const id = userIdParam(c.req.param('id'));
  const db = c.get('db');
  const now = Date.now();

  const target = await db.findUserById(id);
  if (!target || target.deleted_at !== null) throw userNotFound();

  if (target.role === 'admin' && target.disabled_at === null && (await db.countOtherActiveAdmins(id)) === 0) {
    throw lastAdmin();
  }

  await db.softDeleteUser(id, now);
  await db.revokeUserSessions(id, now);
  await db.writeAudit({
    actorUserId: actor.sub,
    action: 'user.delete',
    targetType: 'user',
    targetId: id,
    detail: { identifier: target.identifier, name: target.name },
    now,
  });
  return c.json({ ok: true });
});

// --- POST /admin/users/:id/reset-password ----------------------------------------------

admin.post('/users/:id/reset-password', async (c) => {
  const actor = c.get('auth');
  const id = userIdParam(c.req.param('id'));
  const body = await readJson(c, z.object({ password: passwordSchema, must_change_password: z.boolean().default(false) }));
  const db = c.get('db');
  const now = Date.now();

  const target = await db.findUserById(id);
  if (!target || target.deleted_at !== null) throw userNotFound();

  await db.updateUser(id, {
    password_hash: hashPassword(body.password),
    must_change_password: body.must_change_password,
    updated_at: now,
  });
  await db.revokeUserSessions(id, now);
  await db.writeAudit({
    actorUserId: actor.sub,
    action: 'user.reset_password',
    targetType: 'user',
    targetId: id,
    detail: { identifier: target.identifier },
    now,
  });
  return c.json({ ok: true });
});

// --- GET /admin/users/:id/sessions -----------------------------------------------------

admin.get('/users/:id/sessions', async (c) => {
  const actor = c.get('auth');
  const id = userIdParam(c.req.param('id'));
  const { include_ended } = readQuery(c, z.object({ include_ended: z.enum(['0', '1']).default('0') }));
  const now = Date.now();
  const rows = await c.get('db').listUserSessions(id, include_ended === '1', now);
  return c.json({
    sessions: rows.map(({ refresh_token: _token, ...row }) => ({
      ...row,
      active: row.revoked_at === null && row.expires_at > now,
      current: row.id === actor.sid,
    })),
  });
});

// --- DELETE /admin/sessions/:id --------------------------------------------------------

admin.delete('/sessions/:id', async (c) => {
  const actor = c.get('auth');
  const sessionId = c.req.param('id');
  const notFound = () => new ApiError(404, 'not_found', 'Session not found.');
  if (!uuidSchema.safeParse(sessionId).success) throw notFound();
  const db = c.get('db');
  const session = await db.findSessionById(sessionId);
  if (!session) throw notFound();

  const now = Date.now();
  if (await db.revokeSession(sessionId, now)) {
    const owner = await db.findUserById(session.user_id);
    await db.writeAudit({
      actorUserId: actor.sub,
      action: 'session.revoke',
      targetType: 'session',
      targetId: sessionId,
      detail: { identifier: owner?.identifier ?? '', device_name: session.device_name },
      now,
    });
  }
  return c.json({ ok: true });
});

// --- GET /admin/sync-health ------------------------------------------------------------

admin.get('/sync-health', async (c) => {
  const now = Date.now();
  return c.json({ devices: await c.get('db').listPendingDevices(now), now });
});

// --- DataKK books (stored in Supabase) -------------------------------------------------

admin.get('/books', async (c) => {
  const books = await c.get('db').listBooks();
  return c.json({ books: books.filter(b => !b.archived) });
});

admin.get('/archives', async c => {
  const books = await c.get('db').listMarkedBooks();
  const entries = books.flatMap(book => {
    const hidden = isArchived(book.values[0]!);
    return book.values.flatMap((row, index) => {
      if (!isArchived(row)) return [];
      return [{
        plant: book.plant, period: book.period, version: book.updated_at, index,
        bookArchived: hidden, count: book.row_count,
        document: index ? cellText(row[0]) : '', assetCode: index ? cellText(row[4]) : '',
        assetName: index ? cellText(row[5]) : '', department: index ? cellText(row[3]) : '',
        markedAt: typeof row[31] === 'number' ? row[31] : null, markedBy: cellText(row[32]),
      }];
    });
  });
  return c.json({ entries: entries.sort((a, b) => (b.markedAt ?? 0) - (a.markedAt ?? 0)) },
    200, { 'Cache-Control': 'no-store' });
});

admin.put('/books/:plant/:period', async (c) => {
  const { plant, period } = readPeriod(c.req.param('plant'), c.req.param('period'));
  const { values } = await readJson(c, bookUploadSchema);
  const db = c.get('db');
  const actor = c.get('auth').sub;
  const book = await db.getBook(plant, period);
  const now = Math.max(Date.now(), (book?.updated_at ?? 0) + 1);
  const audit = { action: 'book.uploaded', targetType: 'book', targetId: `${plant}-${period}` };
  if (book) {
    if (isArchived(book.values[0]!)) {
      throw new ApiError(409, 'book_archived', 'Sổ đã đánh dấu xóa. Khôi phục sổ trước khi nhập lại.');
    }
    const incoming = new Map<string, number>();
    for (const row of values.slice(1)) {
      const key = bookKey(row);
      if (key) incoming.set(key, (incoming.get(key) ?? 0) + 1);
    }
    for (const row of book.values.slice(1)) {
      const key = bookKey(row);
      if (!key) continue;
      const copies = incoming.get(key) ?? 0;
      if (isArchived(row)) {
        if (copies) throw new ApiError(409, 'asset_archived',
          `Tài sản ${row[4]} trên chứng từ ${row[0]} đã đánh dấu xóa. Khôi phục hoặc bỏ khỏi file nhập.`);
        values.push(row);
      } else {
        if (!copies) throw new ApiError(409, 'missing_asset',
          `File thiếu tài sản ${row[4]} trên chứng từ ${row[0]}. Đánh dấu xóa trên Portal trước nếu cần loại khỏi sổ.`);
        incoming.set(key, copies - 1);
      }
    }
    carryPeople(values, book.values);
    if (values.length > 20_000) throw new ApiError(409, 'book_full', 'Sổ vượt giới hạn dòng kể cả tài sản đã đánh dấu xóa.');
    const moves = personMoves(values, book.values);
    const { rowCount, etag } = await commitBookChange(db, book, values, actor, now,
      { ...audit, ...(moves.length && { detail: { moves } }) });
    return c.json({ ok: true, plant, period, row_count: rowCount, etag });
  }
  const order = (p: string) => p.slice(2) + p.slice(0, 2);
  const earlier = (await db.listBooks()).filter(b => b.plant === plant && !b.archived && order(b.period) < order(period))
    .sort((a, b) => order(b.period).localeCompare(order(a.period)))[0];
  const source = earlier && (await db.getBook(plant, earlier.period))?.values;
  carryPeople(values, source);
  const moves = personMoves(values, source);
  const { rowCount, etag } = validateBookValues(values);
  const created = await db.insertBook({ plant, period, etag, values, row_count: rowCount, updated_by: actor, updated_at: now });
  if (!created) throw bookConflict();
  await db.writeAudit({ ...audit, actorUserId: actor, detail: { plant, period, ...(moves.length && { moves }), row_count: rowCount, version: now }, now });
  return c.json({ ok: true, plant, period, row_count: rowCount, etag });
});

admin.delete('/books/:plant/:period', async c => {
  const { plant, period } = readPeriod(c.req.param('plant'), c.req.param('period'));
  const { version } = readQuery(c, z.object({ version: z.coerce.number().int().positive().optional() }));
  const db = c.get('db');
  const book = await db.getBook(plant, period);
  if (!book) throw new ApiError(404, 'not_found', 'Không tìm thấy file DataKK này.');
  if (isArchived(book.values[0]!) || (version && version !== book.updated_at)) throw bookConflict();

  const actor = c.get('auth').sub;
  const now = Math.max(Date.now(), book.updated_at + 1);
  const values = [...book.values];
  values[0] = markArchived(values[0]!, now, (await db.findUserById(actor))?.identifier ?? actor);
  await commitBookChange(db, book, values, actor, now, {
    action: 'book.archive', targetType: 'book', targetId: `${plant}-${period}`,
    detail: { before: 'Đang sử dụng', after: 'Đã đánh dấu xóa' },
  });
  return c.json({ ok: true });
});

const restoreSchema = z.object({ version: z.number().int().positive(), index: z.number().int().nonnegative() }).strict();

admin.post('/books/:plant/:period/restore', async c => {
  const { plant, period } = readPeriod(c.req.param('plant'), c.req.param('period'));
  const { version, index } = await readJson(c, restoreSchema);
  const db = c.get('db');
  const book = await db.getBook(plant, period);
  if (!book || book.updated_at !== version) throw bookConflict();
  const values = [...book.values];
  const row = values[index];
  if (!row || !isArchived(row)) throw bookConflict();
  if (index && isArchived(values[0]!)) throw new ApiError(409, 'book_archived', 'Hãy khôi phục sổ DataKK trước.');
  if (index && values.some((r, i) => i > 0 && i !== index && bookKey(r) === bookKey(row))) {
    throw new ApiError(409, 'duplicate_asset', 'Mã tài sản trùng trên cùng chứng từ. Không thể khôi phục.');
  }
  values[index] = unmark(row);
  const now = Math.max(Date.now(), version + 1);
  await commitBookChange(db, book, values, c.get('auth').sub, now, {
    action: index ? 'asset.restore' : 'book.restore', targetType: index ? 'asset' : 'book',
    targetId: index ? cellText(row[4]) : `${plant}-${period}`,
    detail: { before: 'Đã đánh dấu xóa', marked_by: row[32] ?? null, marked_at: row[31] ?? null,
      ...(index ? { identifier: cellText(row[4]), document: cellText(row[0]), after: row.slice(0, 9) }
        : { after: 'Đang sử dụng' }) },
  });
  return c.json({ ok: true });
});

// --- Reports & Excel export ------------------------------------------------------------

admin.get('/reports', async (c) => {
  return c.json({ reports: await c.get('db').listReportSummaries(), now: Date.now() });
});

admin.get('/reports/:plant/:period/export', async (c) => {
  const { plant, period } = readPeriod(c.req.param('plant'), c.req.param('period'));
  const includeDeleted = c.req.query('include_deleted') !== 'false';
  const rows = await c.get('db').listInventoryRows(plant, period);
  const buffer = await buildReportWorkbook(rows, { includeDeleted });
  const fileName = periodFileNames(plant, period).report;

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': String(buffer.byteLength),
      'Cache-Control': 'no-store',
    },
  });
});

// --- Audit -----------------------------------------------------------------------------

const auditQuerySchema = z.object({
  search: z.string().trim().max(128).optional(),
  action: z
    .string()
    .trim()
    .regex(/^[a-z_]+\.([a-z_]+|\*)$/)
    .optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

admin.get('/audit/:id/transactions', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(404, 'not_found', 'Transaction details unavailable.');
  const trace = await c.get('db').getAuditTrace(id);
  if (!trace) throw new ApiError(404, 'not_found', 'Transaction details unavailable.');
  c.header('Cache-Control', 'no-store');
  return c.json(trace);
});

const MOVES_SHOWN = 20;

admin.get('/audit', async (c) => {
  const query = readQuery(c, auditQuerySchema);
  const { entries, next_before } = await c.get('db').listAudit({
    action: query.action,
    search: query.search || undefined,
    before: query.before,
    limit: query.limit,
  });
  // An import can change thousands of people. The searched ones come first; an asset's page has its full history.
  const term = query.search?.toLowerCase();
  for (const entry of entries) {
    const moves = entry.detail?.moves;
    if (!Array.isArray(moves) || moves.length <= MOVES_SHOWN) continue;
    const hit = (text: unknown) => Boolean(term) && String(text).toLowerCase().includes(term!);
    entry.detail = { ...entry.detail, moves_total: moves.length,
      moves: [...moves.filter(hit), ...moves.filter(text => !hit(text))].slice(0, MOVES_SHOWN) };
  }
  return c.json({ entries, next_before });
});

// --- Sub-routers -----------------------------------------------------------------------

admin.route('/master-data', masterDataAdmin);
admin.route('/app-releases', releasesAdmin);

export default admin;
