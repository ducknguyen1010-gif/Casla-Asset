import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/index';
import { REPORT_TITLES } from '../src/inventory/ledger';
import { markArchived } from '../src/inventory/books';
import { accessPolicy } from '../src/lib/access';
import { loadConfig } from '../src/lib/config';
import { sha256Hex } from '../src/lib/password';
import { MemoryStore, type InventoryBookRow } from '../src/lib/store';
import { seed } from '../scripts/seed-mock';

let tmpDir: string;
let store: MemoryStore;
let app: ReturnType<typeof createApp>;

async function jsonReq(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await app.request(url, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null };
}

async function loginAs(identifier: string, password: string, client_type: 'admin_web' | 'mobile' | 'web' = 'admin_web') {
  const res = await jsonReq('POST', '/auth/login', {
    identifier,
    password,
    client_type,
    device_name: 'test-device',
  });
  expect(res.status).toBe(200);
  return res.data as { access_token: string; refresh_token: string; user: { id: string; identifier: string; role: string } };
}

async function assign(auth: Record<string, string>, id: string, group: string, plants: string[] | null = null) {
  const { revision } = (await jsonReq('GET', '/admin/access', undefined, auth)).data;
  expect((await jsonReq('POST', '/admin/access', { revision, ids: [id], group, overrides: {}, plants }, auth)).status).toBe(200);
}

it('chỉ yêu cầu mật khẩu khởi tạo khi chưa có quản trị viên', async () => {
  const input = { identifier: 'admin', name: 'Admin', password: loadConfig({}).defaultAdminPassword };
  await expect(new MemoryStore().ensureDefaultAdmin(input)).rejects.toThrow('DEFAULT_ADMIN_PASSWORD');
  await expect(store.ensureDefaultAdmin(input)).resolves.toBe(false);
});

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'casla-local-test-'));
  store = new MemoryStore();
  await store.ensureDefaultAdmin({ identifier: 'admin', name: 'Admin', password: 'test-only-admin' });
  const cfg = loadConfig({
    JWT_SECRET: 'test-jwt-secret-local',
    RELEASES_DIR: tmpDir,
  });
  app = createApp({ store, cfg });
});

afterAll(async () => {
  if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('Casla-Asset-Local backend API', () => {
  it('chặn xóa trực tiếp và thay Excel khi còn liên kết DataKK, kể cả dòng ẩn và giao dịch ngoài sổ', async () => {
    const auth = { Authorization: 'Bearer ' + (await loginAs('admin', 'test-only-admin')).access_token };
    const post = (body: unknown) => jsonReq('POST', '/admin/master-data', body, auth);
    const plants = ['0001', '0002'].map(plant => ({ plant, plant_name: plant, company_code: '01', company_name: 'A' }));
    const statuses = ['01', '02', '03', '04'].map(code => ({ code, name: 'Tên mới', default_quantity: 1 }));
    const departments = [
      { plant: '0001', code: 'BP', name: 'Kho' }, { plant: '0002', code: 'BP', name: 'Kho khác' },
      { plant: '0002', code: 'SX', name: 'Sản xuất' },
    ];
    expect((await post({ plants, statuses, departments })).status).toBe(200);
    const now = Date.now();
    await store.insertBook({ plant: '0001', period: '0126', row_count: 0, etag: 'a', updated_at: now, updated_by: null,
      values: [markArchived(['Chứng từ'], now, 'admin'),
        markArchived(['CT', '0126', 'BP', 'Kho', 'TS01', 'Máy', 'Cái', 1, 1], now, 'admin')] });
    await store.insertBook({ plant: '0001', period: '0226', row_count: 1, etag: 'b', updated_at: now, updated_by: null,
      values: [['Chứng từ'], ['CT', '0226', 'BP', 'Kho', 'TS02', 'Máy', 'Cái', 1, '02 - Tên cũ']] });
    await store.insertInventoryRows({ plant: '0002', period: '0326', taker: 'qa', receivedAt: now, records: [{
      transaction_id: 'PDA1-20260322100000-000001', document: 'CT', department_code: 'SX', department_name: 'Xưởng',
      asset_code: 'TS03', asset_name: 'Máy', unit: 'Cái', book_quantity: 0, counted_quantity: 1,
      status: '03 - Tên cũ', performed_date: '22/03/2026', performed_time: '10:00:00', device: 'QA',
    }] });
    const original = await store.getMasterData();
    const remove = async (kind: string, entry: unknown) =>
      post({ kind, entry, action: 'delete', updated_at: (await store.getMasterData())!.updated_at });
    for (const [kind, entry, asset] of [
      ['departments', departments[0], 'TS01'], ['statuses', statuses[0], 'TS01'], ['statuses', statuses[1], 'TS02'],
      ['departments', departments[2], 'TS03'], ['statuses', statuses[2], 'TS03'],
    ] as const) {
      const result = await remove(kind, entry);
      expect(result.status).toBe(409);
      expect(result.data.error).toMatchObject({ code: 'master_in_use', message: expect.stringContaining(asset) });
    }
    expect((await post({ plants, statuses, departments: departments.slice(1) })).status).toBe(409);
    expect((await post({ plants, statuses: statuses.slice(1), departments })).status).toBe(409);
    expect((await post({ plants: plants.slice(1), statuses, departments: departments.slice(1) })).status).toBe(409);
    expect(await store.getMasterData()).toEqual(original);
    expect((await remove('departments', departments[1])).status).toBe(200);
    expect((await remove('statuses', statuses[3])).status).toBe(200);
    vi.spyOn(store, 'masterReferences').mockImplementation(() => { throw new Error('read failed'); });
    expect((await remove('statuses', statuses[0])).status).toBe(500);
    expect((await store.getMasterData())!.statuses).toHaveLength(3);
  });

  it('sửa và xóa đúng dòng theo phiên bản, bảo vệ nhà máy đang dùng', async () => {
    const path = '/admin/master-data';
    const auth = { Authorization: 'Bearer ' + (await loginAs('admin', 'test-only-admin')).access_token };
    const post = (body: unknown) => jsonReq('POST', path, body, auth);
    const read = () => jsonReq('GET', path, undefined, auth).then(r => r.data);
    const plant = { company_code: '001', company_name: 'A', plant: '0001', plant_name: 'Kho' };
    const other = { ...plant, plant: '0002' };
    const dept = { plant: '0001', code: '01', name: 'Kho' };
    const status = { code: '01', name: 'Mới', default_quantity: 1 };
    await post({ plants: [plant, other], statuses: [status], departments: [dept, { ...dept, plant: '0002' }] });
    const change = async (kind: string, entry: unknown, action = 'delete') =>
      post({ kind, entry, action, updated_at: (await read()).updated_at });
    const old = await read();
    expect((await change('plants', plant)).status).toBe(409);
    expect((await change('plants', { ...plant, plant_name: 'Kho A' }, 'edit')).status).toBe(200);
    expect((await post({ kind: 'statuses', entry: status, action: 'delete', updated_at: old.updated_at })).status).toBe(409);
    expect((await post({ kind: 'statuses', entry: status, action: 'delete' })).status).toBe(409);
    expect((await change('statuses', { ...status, default_quantity: 0 }, 'edit')).status).toBe(200);
    expect((await change('departments', { ...dept, name: 'Kho B' }, 'edit')).status).toBe(200);
    expect(await read()).toMatchObject({ plants: [{ plant_name: 'Kho A' }, other], statuses: [{ default_quantity: 0 }],
      departments: [{ name: 'Kho B' }, { name: 'Kho' }] });
    expect((await change('departments', dept)).status).toBe(200);
    expect((await read()).departments).toEqual([{ ...dept, plant: '0002' }]);
    expect((await change('plants', plant)).status).toBe(200);
    expect((await change('statuses', status)).status).toBe(200);
    expect((await change('departments', { ...dept, plant: '0002' })).status).toBe(200);
    await store.insertBook({ plant: '0002', period: '0126', values: [['header']], row_count: 0,
      etag: 'test', updated_at: Date.now(), updated_by: null });
    expect((await change('plants', other)).status).toBe(409);
    expect(await read()).toMatchObject({ plants: [other], statuses: [], departments: [] });
  });

  it('tạo từng mục từ danh mục trống, giữ dữ liệu khác và chặn ghi đè từ Excel cũ', async () => {
    const path = '/admin/master-data';
    const auth = { Authorization: 'Bearer ' + (await loginAs('admin', 'test-only-admin')).access_token };
    const post = (body: unknown) => jsonReq('POST', path, body, auth);
    const plant = { company_code: '001', company_name: 'Test', plant: '0001', plant_name: 'Kho' };
    const status = { code: '01', name: 'Mất', default_quantity: 0 };
    const department = { plant: '0001', code: '01', name: 'Kho' };
    const add = (kind: string, entry: unknown) => post({ kind, entry });
    expect((await add('departments', department)).status).toBe(404);
    expect((await add('plants', plant)).status).toBe(200);
    expect((await add('statuses', status)).status).toBe(200);
    const old = (await jsonReq('GET', path, undefined, auth)).data;
    expect((await add('departments', department)).status).toBe(200);
    expect((await add('plants', plant)).status).toBe(409);
    expect((await add('statuses', status)).status).toBe(409);
    expect((await add('departments', department)).status).toBe(409);
    expect((await add('departments', { ...department, code: '=1' })).status).toBe(400);
    expect((await post(old)).status).toBe(409);
    expect(await store.saveMasterData(old, 'test', Date.now(), old.updated_at)).toBe(false);
    const current = (await jsonReq('GET', path, undefined, auth)).data;
    expect(current).toMatchObject({ plants: [plant], statuses: [status], departments: [department] });
    expect((await post(current)).status).toBe(200);
    await jsonReq('POST', '/admin/users', { identifier: 'staff01', name: 'Test', password: '1234', company_code: '001' }, auth);
    const user = await loginAs('staff01', '1234', 'web');
    expect((await jsonReq('POST', path, { kind: 'plants', entry: plant }, {
      Authorization: 'Bearer ' + user.access_token,
    })).status).toBe(403);
  });

  it('enforces job grants, personal overrides and plant limits on current sessions', async () => {
    const admin = await loginAs('admin', 'test-only-admin');
    const auth = { Authorization: 'Bearer ' + admin.access_token };
    const create = async (identifier: string) => (await jsonReq('POST', '/admin/users',
      { identifier, name: 'Test', password: '1234', company_code: '6710' }, auth)).data.user.id;
    const ids = [await create('job01'), await create('job02')];
    const session = await loginAs('job01', '1234', 'web');
    const user = { Authorization: 'Bearer ' + session.access_token };
    await jsonReq('POST', '/admin/master-data', {
      plants: ['6711', '6712'].map(plant => ({ company_code: '6710', company_name: 'Test', plant, plant_name: plant })),
      statuses: [{ code: '01', name: 'OK', default_quantity: 1 }], departments: [],
    }, auth);
    const get = (path: string) => jsonReq('GET', path, undefined, user);
    const post = (path: string, body: unknown) => jsonReq('POST', path, body, user);
    const save = (body: unknown) => jsonReq('POST', '/admin/access', body, auth);
    const policy = async () => (await jsonReq('GET', '/admin/access', undefined, auth)).data;
    const bulk = { revision: 0, ids, group: 'staff', overrides: {}, plants: ['6710:6711'] };
    expect((await post('/admin/access', bulk)).status).toBe(403);
    expect((await save({ ...bulk, group: 'admin' })).status).toBe(400);
    expect((await save({ ...bulk, plants: ['6720:6721'] })).status).toBe(400);
    expect((await save(bulk)).status).toBe(200);
    expect((await save(bulk)).status).toBe(409);
    expect((await get('/inventory/master')).data.plants.map((p: {plant:string}) => p.plant)).toEqual(['6711']);
    expect((await get('/inventory/periods')).data.companies[0].plants).toHaveLength(1);
    expect((await get('/inventory/6712/1226/data')).status).toBe(403);
    expect((await get('/inventory/6712/1226/records')).status).toBe(403);
    expect((await get('/inventory/export')).status).toBe(403);
    const label = (plant: string) => post('/inventory/print', { type: 'print', plants: [plant] });
    expect((await label('6711')).status).toBe(403);
    for (const operation of ['create', 'update', 'archive']) {
      const fields = operation === 'archive' ? {} :
        { assetName: 'Test', unit: 'Cái', departmentCode: 'BP', quantity: 1, statusCode: '01' };
      expect((await post('/inventory/6711/1226/assets', {
        operation, version: 1, document: 'DOC', assetCode: 'A', ...fields,
      })).status).toBe(403);
    }
    const config = await policy();
    config.groups.staff = ['view', 'print'];
    expect((await save(config)).status).toBe(200);
    expect((await label('6711')).status).toBe(200);
    expect((await label('6712')).status).toBe(403);
    expect((await post('/inventory/6711/1226/records', {})).status).toBe(403);
    expect((await post('/inventory/6711/1226/records/abc/delete-mark', {})).status).toBe(403);
    const assign = async (overrides: object) => save({ ids: [ids[0]], revision: (await policy()).revision, group: 'staff', overrides });
    await assign({ print: false, create: true });
    expect((await label('6711')).status).toBe(403);
    expect((await get('/inventory/master')).data.rights).toEqual(['view', 'create']);
    const newId = await create('job03');
    const list = (await jsonReq('GET', '/admin/users', undefined, auth)).data.users;
    for (const id of [newId, ids[1]]) expect(list.find((u: {id:string}) => u.id === id).access.rights).toEqual(['view', 'print']);
    await assign({ view: false });
    expect((await get('/inventory/master')).status).toBe(403);
    const audit = await store.listAudit({ action: 'access.update', limit: 20 });
    expect(audit.entries).toHaveLength(4);
    expect(audit.entries[0]?.detail).not.toHaveProperty('policy');
    expect(audit.entries[0]?.actor_user_id).toBe(admin.user.id);
  });

  it('stores policy independently, rejects stale updates and rolls back audit failures', async () => {
    const actor = (await loginAs('admin', 'test-only-admin')).user.id;
    const change = { identifier: 'QA' };
    const saved = await Promise.all([1, 2].map(n => store.savePolicy(0, { n }, actor, change)));
    expect(saved.filter(Boolean)).toHaveLength(1);
    const current = await store.latestPolicy();
    expect(current?.id).toBe(1);
    await store.writeAudit({ actorUserId: actor, action: 'access.update', detail: { policy: { n: 999 } } });
    expect(await store.latestPolicy()).toEqual(current);
    store.writeAudit = async () => { throw new Error('audit unavailable'); };
    await expect(store.savePolicy(1, { n: 3 }, actor, change)).rejects.toThrow('audit unavailable');
    expect(await store.latestPolicy()).toEqual(current);
  });

  it('serves /health', async () => {
    const res = await jsonReq('GET', '/health');
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ ok: true, mode: 'local-supabase' });
  });

  it('logs in, refreshes without rotation, and changes password', async () => {
    const bad = await jsonReq('POST', '/auth/login', { identifier: 'admin', password: 'wrong' });
    expect(bad.status).toBe(401);

    const session = await loginAs('ADMIN', 'test-only-admin', 'admin_web');
    expect(session.user.identifier).toBe('admin');

    const refreshed = await jsonReq('POST', '/auth/refresh', {
      refresh_token: session.refresh_token,
      pending_rows: 3,
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.data.refresh_token).toBe(session.refresh_token);

    const changed = await jsonReq(
      'POST',
      '/auth/change-password',
      { old_password: 'test-only-admin', new_password: 'newpass' },
      { Authorization: `Bearer ${session.access_token}` },
    );
    expect(changed.status).toBe(200);

    const oldLogin = await jsonReq('POST', '/auth/login', { identifier: 'admin', password: 'test-only-admin' });
    expect(oldLogin.status).toBe(401);
    const newLogin = await loginAs('admin', 'newpass');
    expect(newLogin.user.role).toBe('admin');
  });

  it('manages users, import, and protects the last admin', async () => {
    const admin = await loginAs('admin', 'test-only-admin');
    const auth = { Authorization: `Bearer ${admin.access_token}` };

    const demoteSelf = await jsonReq('PATCH', `/admin/users/${admin.user.id}`, { role: 'user' }, auth);
    expect(demoteSelf.status).toBe(409);
    expect(demoteSelf.data.error.code).toBe('last_admin');

    const created = await jsonReq(
      'POST',
      '/admin/users',
      { identifier: 'nv001', name: 'Nguyễn Văn A', role: 'user', company_code: '6710', password: '1234' },
      auth,
    );
    expect(created.status).toBe(201);

    // Underscore wildcard safety check
    const underscore = await jsonReq(
      'POST',
      '/admin/users',
      { identifier: 'nv_01', name: 'User Underscore', role: 'user', company_code: '6710', password: '1234' },
      auth,
    );
    expect(underscore.status).toBe(201);

    const imported = await jsonReq(
      'POST',
      '/admin/users/import',
      {
        update_existing: true,
        users: [
          { identifier: 'nv001', name: 'Nguyễn Văn A Updated', role: 'user', company_code: '6710', password: '9999' },
          { identifier: 'nv002', name: 'Trần Thị B', role: 'user', company_code: '6720', password: '5678' },
        ],
      },
      auth,
    );
    expect(imported.status).toBe(200);
    expect(imported.data.summary).toEqual({ created: 1, updated: 1, unchanged: 0, exists: 0, rejected: 0 });

    // Import must not overwrite existing user password
    const nv1 = await loginAs('nv001', '1234', 'mobile');
    expect(nv1.user.identifier).toBe('nv001');
  });

  it('uploads master data and DataKK book, supports ETag 304, writes rows, marks deleted, and exports valid Excel', async () => {
    const admin = await loginAs('admin', 'test-only-admin');
    const adminAuth = { Authorization: `Bearer ${admin.access_token}` };

    const masterRes = await jsonReq(
      'POST',
      '/admin/master-data',
      {
        plants: [
          { company_code: '6710', company_name: 'Casla 1', plant: '6711', plant_name: 'Nhà máy 1' },
          { company_code: '6720', company_name: 'Casla 2', plant: '6721', plant_name: 'Nhà máy 2' },
        ],
        statuses: [
          { code: '01', name: 'Đang sử dụng', default_quantity: 1 },
          { code: '02', name: 'Hỏng', default_quantity: 0 },
        ],
        departments: [{ plant: '6711', code: 'BP01', name: 'Sản xuất' }],
      },
      adminAuth,
    );
    expect(masterRes.status).toBe(200);

    await jsonReq(
      'POST',
      '/admin/users',
      { identifier: 'taker1', name: 'Người KK', role: 'user', company_code: '6710', password: '1234' },
      adminAuth,
    );
    const taker = await loginAs('taker1', '1234', 'mobile');
    await assign(adminAuth, taker.user.id, 'manager');
    const takerAuth = { Authorization: `Bearer ${taker.access_token}` };

    // Filtered master data for taker (company 6710 only)
    const master = await jsonReq('GET', '/inventory/master', undefined, takerAuth);
    expect(master.status).toBe(200);
    expect(master.data.plants).toHaveLength(1);
    expect(master.data.plants[0].plant).toBe('6711');

    // Forbidden plant
    const forbidden = await jsonReq('GET', '/inventory/6721/1226/data', undefined, takerAuth);
    expect(forbidden.status).toBe(403);

    // Missing book returns created: true
    const missing = await jsonReq('GET', '/inventory/6711/1226/data', undefined, takerAuth);
    expect(missing.status).toBe(200);
    expect(missing.data.created).toBe(true);

    // Upload DataKK book
    const bookValues = [
      ['Chứng từ kiểm kê', 'Kỳ', 'Mã BP sử dụng', 'BP sử dụng', 'Mã Tài Sản', 'Tên tài sản', 'ĐVT', 'SL sổ sách', 'Trạng thái'],
      ['DOC001', '1226', 'BP01', 'Sản xuất', 'TS001', 'Máy cắt', 'Cái', 2, '01 - Đang sử dụng'],
    ];
    const upBook = await jsonReq('PUT', '/admin/books/6711/1226', { values: bookValues }, adminAuth);
    expect(upBook.status).toBe(200);
    expect(upBook.data.row_count).toBe(1);

    const book = await jsonReq('GET', '/inventory/6711/1226/data', undefined, takerAuth);
    expect(book.status).toBe(200);
    expect(book.data.values).toEqual(bookValues);
    const etag = book.headers.get('ETag');
    expect(etag).toBeTruthy();

    const notMod = await app.request('/inventory/6711/1226/data', {
      headers: { ...takerAuth, 'If-None-Match': etag! },
    });
    expect(notMod.status).toBe(304);

    // Write records + duplicate idempotency
    const record1 = {
      transaction_id: 'PDA1-20261222100000-000001',
      document: 'DOC001',
      department_code: 'BP01',
      department_name: 'Sản xuất',
      asset_code: 'TS001',
      asset_name: 'Máy cắt',
      unit: 'Cái',
      book_quantity: 2,
      counted_quantity: 2,
      status: '01 - Đang sử dụng',
      note: 'OK',
      performed_date: '22/12/2026',
      performed_time: '10:00:00',
      device: 'Zebra-TC26',
    };
    const record2 = { ...record1, transaction_id: 'PDA1-20261222100001-000002', asset_code: 'TS002', counted_quantity: 1 };

    const write1 = await jsonReq('POST', '/inventory/6711/1226/records', { records: [record1, record2] }, takerAuth);
    expect(write1.status).toBe(200);
    expect(write1.data.results).toEqual([
      { transaction_id: record1.transaction_id, status: 'written' },
      { transaction_id: record2.transaction_id, status: 'written' },
    ]);

    const writeDup = await jsonReq('POST', '/inventory/6711/1226/records', { records: [record1] }, takerAuth);
    expect(writeDup.data.results).toEqual([{ transaction_id: record1.transaction_id, status: 'duplicate' }]);

    // Mark record2 deleted
    const mark = await jsonReq(
      'POST',
      `/inventory/6711/1226/records/${record2.transaction_id}/delete-mark`,
      { device: 'Zebra-TC26' },
      takerAuth,
    );
    expect(mark.status).toBe(200);
    expect(mark.data.status).toBe('marked');

    // v2 records include deleted mark; legacy omits deleted row
    const recsV2 = await jsonReq('GET', '/inventory/6711/1226/records?layout=2', undefined, takerAuth);
    expect(recsV2.data.values).toHaveLength(3);
    expect(recsV2.data.values[0]).toEqual(REPORT_TITLES);
    expect(recsV2.data.values[2][12]).toBe('X');

    const recsLegacy = await jsonReq('GET', '/inventory/6711/1226/records', undefined, takerAuth);
    expect(recsLegacy.data.values).toHaveLength(2);

    // Report summary
    const summaries = await jsonReq('GET', '/admin/reports', undefined, adminAuth);
    expect(summaries.data.reports).toHaveLength(1);
    expect(summaries.data.reports[0]).toMatchObject({
      plant: '6711',
      period: '1226',
      rows: 2,
      active_rows: 1,
      deleted_rows: 1,
    });

    // User-facing merged periods endpoint
    const periodsRes = await jsonReq('GET', '/inventory/periods', undefined, takerAuth);
    expect(periodsRes.status).toBe(200);
    expect(periodsRes.data.periods).toHaveLength(1);
    expect(periodsRes.data.periods[0]).toMatchObject({
      plant: '6711',
      plant_name: 'Nhà máy 1',
      company_code: '6710',
      company_name: 'Casla 1',
      period: '1226',
      book_rows: 1,
      counted_rows: 2,
      active_counted_rows: 1,
      deleted_rows: 1,
    });
    expect(periodsRes.data.companies).toEqual([
      {
        company_code: '6710',
        company_name: 'Casla 1',
        plants: [{ plant: '6711', plant_name: 'Nhà máy 1' }],
      },
    ]);

    // Export Excel and verify workbook content
    const exportRes = await app.request('/admin/reports/6711/1226/export', { headers: adminAuth });
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('Content-Disposition')).toContain('BBKK-6711-1226.xlsx');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await exportRes.arrayBuffer());
    const ws = wb.getWorksheet('Mẫu BBKK');
    expect(ws).toBeDefined();
    expect(ws!.rowCount).toBe(3);
    expect(ws!.getRow(1).getCell(1).value).toBe('STT');
    expect(ws!.getRow(1).getCell(21).value).toBe('Người xóa');
    expect(ws!.getRow(2).getCell(5).value).toBe('TS001');
    expect(ws!.getRow(2).getCell(18).value).toBe('taker1');
    expect(ws!.getRow(3).getCell(13).value).toBe('X');

    // Asset media endpoint
    await store.upsertAssetMedia([
      { asset_code: 'TS001', image_url: '/asset-images/cnc-machine.jpg', caption: 'Máy cắt', updated_at: Date.now() },
    ]);
    const mediaRes = await jsonReq('GET', '/inventory/media', undefined, takerAuth);
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.data.media.TS001.image_url).toBe('/asset-images/cnc-machine.jpg');

    // Scoped exports: period, quarter, year, range
    for (const [qs, expectedName] of [
      ['scope=period&plant=6711&period=1226', 'BaoCao-KKTS-6711-1226.xlsx'],
      ['scope=quarter&plant=6711&quarter=4&year=2026', 'BaoCao-KKTS-6711-Q4-2026.xlsx'],
      ['scope=year&plant=ALL&year=2026', 'BaoCao-KKTS-ALL-Nam-2026.xlsx'],
      ['scope=range&plant=6711&from_period=0126&to_period=1226', 'BaoCao-KKTS-6711-0126-1226.xlsx'],
    ] as const) {
      const res = await app.request(`/inventory/export?${qs}`, { headers: takerAuth });
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Disposition')).toContain(expectedName);
      const swb = new ExcelJS.Workbook();
      await swb.xlsx.load(await res.arrayBuffer());
      expect(swb.getWorksheet('Tổng hợp')).toBeDefined();
      expect(swb.getWorksheet('Chi tiết BBKK')?.rowCount).toBe(3);
    }

    // Invalid range (from > to) returns 400
    const badRange = await app.request('/inventory/export?scope=range&plant=ALL&from_period=1226&to_period=0326', {
      headers: takerAuth,
    });
    expect(badRange.status).toBe(400);
    expect(((await badRange.json()) as { error: { code: string } }).error.code).toBe('invalid_request');

    // Unauthorized company export returns 403
    const forbiddenCompany = await app.request('/inventory/export?scope=year&company_code=6720&plant=ALL&year=2026', {
      headers: takerAuth,
    });
    expect(forbiddenCompany.status).toBe(403);
    expect(((await forbiddenCompany.json()) as { error: { code: string } }).error.code).toBe('forbidden');

    // Admin exporting specific company returns CTY-<code> filename
    const adminCompanyExport = await app.request('/inventory/export?scope=year&company_code=6710&plant=ALL&year=2026', {
      headers: adminAuth,
    });
    expect(adminCompanyExport.status).toBe(200);
    expect(adminCompanyExport.headers.get('Content-Disposition')).toContain('BaoCao-KKTS-CTY-6710-Nam-2026.xlsx');
  });

  it('scopes portal changes, keeps archived data, prevents stale writes and audits actual actor', async () => {
    const admin = await loginAs('admin', 'test-only-admin');
    const adminAuth = { Authorization: `Bearer ${admin.access_token}` };
    await jsonReq('POST', '/admin/master-data', {
      plants: [
        { company_code: '6710', company_name: 'A', plant: '6711', plant_name: 'A' },
        { company_code: '6720', company_name: 'B', plant: '6721', plant_name: 'B' },
      ],
      statuses: [{ code: '01', name: 'Đang sử dụng', default_quantity: 1 }],
      departments: [{ plant: '6711', code: 'BP01', name: 'Xưởng' }],
    }, adminAuth);
    await jsonReq('POST', '/admin/users', {
      identifier: 'editor', name: 'Editor', role: 'user', company_code: '6710', password: '1234',
    }, adminAuth);
    const user = await loginAs('editor', '1234', 'web');
    await assign(adminAuth, user.user.id, 'manager');
    const auth = { Authorization: `Bearer ${user.access_token}` };
    const header = ['Chứng từ', 'Kỳ', 'Mã BP', 'BP', 'Mã tài sản', 'Tên', 'ĐVT', 'SL', 'TT'];
    await jsonReq('PUT', '/admin/books/6711/1226', { values: [header] }, adminAuth);
    const url = '/inventory/6711/1226';
    const get = async () => (await jsonReq('GET', url + '/data?portal=1', undefined, auth)).data;
    const post = (body: unknown) => jsonReq('POST', url + '/assets', body, auth);
    const initial = await get();
    const create = { operation: 'create', version: initial.version, document: 'D1', assetCode: 'A1',
      assetName: 'Máy', departmentCode: 'BP01', unit: 'Cái', quantity: 4, statusCode: '01' };
    expect((await jsonReq('POST', '/inventory/6721/1226/assets', create, auth)).status).toBe(403);
    expect((await post({ ...create, quantity: -1 })).status).toBe(400);
    expect((await post({ ...create, departmentCode: 'BAD' })).status).toBe(400);
    const auditFailure = vi.spyOn(store, 'writeAudit').mockRejectedValueOnce(new Error('audit unavailable'));
    expect((await post(create)).status).toBe(503);
    auditFailure.mockRestore();
    expect(await get()).toEqual(initial);
    const saved = await post(create);
    expect(saved.status).toBe(200);
    expect((await post(create)).status).toBe(409);
    expect((await post({ ...create, version: saved.data.version })).status).toBe(409);
    const updated = await post({ ...create, operation: 'update', version: saved.data.version, quantity: 7 });
    expect(updated.status).toBe(200);
    const report = await app.request('/inventory/export?scope=period&period=1226&plant=6711', { headers: auth });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await report.arrayBuffer());
    expect(wb.worksheets[0]!.getRow(5).getCell(8).value).toBe(7);
    expect(wb.worksheets[0]!.getRow(5).getCell(10).value).toBe(0);
    expect(wb.worksheets[0]!.getRow(5).getCell(11).value).toBe(7);
    const archive = { operation: 'archive', document: 'D1', assetCode: 'A1', version: updated.data.version };
    expect((await post(archive)).status).toBe(200);
    const book = await get();
    expect(book.values).toEqual([header]);
    expect(book.archived).toEqual([['D1', 'A1']]);
    expect((await post({ ...create, version: book.version })).status).toBe(409);
    const raw = await store.getBook('6711', '1226');
    expect(raw!.row_count).toBe(0);
    expect(raw!.values[1]![7]).toBe(7);
    expect((await jsonReq('GET', url + '/data', undefined, auth)).data).toEqual({ values: [header] });
    expect((await jsonReq('GET', '/admin/audit', undefined, auth)).status).toBe(403);
    const audit = await jsonReq('GET', '/admin/audit?action=asset.*&search=A1', undefined, adminAuth);
    expect(audit.data.entries).toMatchObject(['archive', 'update', 'create'].map(op => ({
      actor_identifier: 'editor', action: 'asset.' + op, detail: { plant: '6711', period: '1226', document: 'D1' },
    })));
  });

  it('archives a whole book and restores its independently marked assets only on request', async () => {
    const admin = await loginAs('admin', 'test-only-admin');
    const auth = { Authorization: `Bearer ${admin.access_token}` };
    const url = '/admin/books/6711/1226';
    const dataUrl = '/inventory/6711/1226/data';
    const header = ['Chứng từ', 'Kỳ', 'Mã BP', 'BP', 'Mã tài sản', 'Tên', 'ĐVT', 'SL', 'TT'];
    const row = ['D1', '1226', 'BP01', 'Xưởng', 'A1', 'Máy', 'Cái', 4, '01', 'ghi chú'];
    const other = ['D1', '1226', 'BP01', 'Xưởng', 'A2', 'Bàn', 'Cái', 1, '01'];
    const upload = (values: (string | number)[][]) => jsonReq('PUT', url, { values }, auth);
    const get = async (path: string) => (await jsonReq('GET', path, undefined, auth)).data;
    const list = async () => (await get('/admin/archives')).entries;
    const restore = (version: number, index: number) => jsonReq('POST', url + '/restore', { version, index }, auth);
    await jsonReq('POST', '/admin/master-data', {
      plants: [{ company_code: '6710', company_name: 'A', plant: '6711', plant_name: 'A' }],
      statuses: [{ code: '01', name: 'Đang sử dụng', default_quantity: 1 }],
      departments: [{ plant: '6711', code: 'BP01', name: 'Xưởng' }],
    }, auth);
    await jsonReq('POST', '/admin/users', {
      identifier: 'viewer', name: 'Viewer', role: 'user', company_code: '6710', password: '1234',
    }, auth);
    const viewer = await loginAs('viewer', '1234', 'web');
    await assign(auth, viewer.user.id, 'manager');
    const user = { Authorization: `Bearer ${viewer.access_token}` };
    expect((await jsonReq('GET', '/admin/archives', undefined, user)).status).toBe(403);
    expect((await jsonReq('POST', url + '/restore', { version: 1, index: 0 }, user)).status).toBe(403);
    expect((await upload([header, row, other])).status).toBe(200);
    expect((await upload([header, other])).status).toBe(409);
    const original = await get(dataUrl + '?portal=1');
    expect((await jsonReq('POST', '/inventory/6711/1226/assets', {
      operation: 'archive', version: original.version, document: 'D1', assetCode: 'A1',
    }, user)).status).toBe(200);
    expect((await upload([header, row, other])).status).toBe(409);
    expect((await upload([header, other])).status).toBe(200);
    expect((await list())[0]).toMatchObject({ assetCode: 'A1', markedBy: 'viewer' });
    expect((await jsonReq('DELETE', url + '?version=' + original.version, undefined, auth)).status).toBe(409);
    expect((await jsonReq('DELETE', url, undefined, auth)).status).toBe(200);
    expect((await jsonReq('DELETE', url, undefined, auth)).status).toBe(409);
    expect((await upload([header, row])).status).toBe(409);
    expect((await get('/admin/books')).books).toHaveLength(0);
    expect((await get('/inventory/periods')).periods).toHaveLength(0);
    expect((await get(dataUrl)).values).toEqual([]);
    expect((await store.getBook('6711', '1226'))!.values).toHaveLength(3);
    const hidden = await list();
    expect(hidden).toHaveLength(2);
    const version = hidden[0].version;
    expect((await restore(version, 2)).status).toBe(409);
    const failure = vi.spyOn(store, 'writeAudit').mockRejectedValueOnce(new Error('audit unavailable'));
    expect((await restore(version, 0)).status).toBe(503);
    failure.mockRestore();
    expect(await list()).toEqual(hidden);
    expect((await restore(version, 0)).status).toBe(200);
    expect((await get(dataUrl)).values).toEqual([header, other]);
    expect((await restore(version, 2)).status).toBe(409);
    const [asset] = await list();
    expect((await restore(asset.version, asset.index)).status).toBe(200);
    expect((await get(dataUrl)).values).toEqual([header, other, row]);
    expect((await get('/admin/books')).books[0].row_count).toBe(2);
    expect(await list()).toEqual([]);
    const logs = (await get('/admin/audit')).entries;
    expect(logs.slice(0, 3)).toMatchObject([
      { action: 'asset.restore', actor_identifier: 'admin', detail: { identifier: 'A1', marked_by: 'viewer', document: 'D1' } },
      { action: 'book.restore', actor_identifier: 'admin', detail: { marked_by: 'admin', row_count: 1 } },
      { action: 'book.archive', actor_identifier: 'admin', detail: { plant: '6711', period: '1226' } },
    ]);
  });

  it('chỉ trả tài sản đứng tên cho nhân viên, theo nhà máy cho quản lý tài sản, và để IT cập nhật sửa chữa', async () => {
    const auth = { Authorization: 'Bearer ' + (await loginAs('admin', 'test-only-admin')).access_token };
    const plant = (code: string) => ({ company_code: '6710', company_name: 'A', plant: code, plant_name: code });
    await jsonReq('POST', '/admin/master-data', { plants: [plant('6711'), plant('6712')],
      statuses: [['01', 'Đang sử dụng'], ['03', 'Thất lạc'], ['06', 'Đang sửa chữa'], ['08', 'Huỷ phế'], ['09', 'Điều chuyển']]
        .map(([code, name]) => ({ code, name, default_quantity: 1 })),
      departments: [{ plant: '6711', code: 'BP', name: 'Kho' }] }, auth);
    const login = async (identifier: string, group?: string, plants?: string[]) => {
      const { id } = (await jsonReq('POST', '/admin/users', { identifier, name: 'Tên ' + identifier, company_code: '6710', password: '1234' }, auth)).data.user;
      if (group) await assign(auth, id, group, plants);
      return { Authorization: 'Bearer ' + (await loginAs(identifier, '1234', 'web')).access_token };
    };
    const [old, staff, hcns, it, exporter] = [await login('NV001'), await login('NV002', 'staff'),
      await login('HCNS1', 'manager', ['6710:6711']), await login('IT01', 'it'), await login('NV003')];
    const header = ['Chứng từ', 'Kỳ', 'Mã BP', 'BP', 'Mã tài sản', 'Tên', 'ĐVT', 'SL', 'Trạng thái', 'Ghi chú', 'Mã người quản lý'];
    const row = (code: string, holder: string, period = '1226') => ['D1', period, 'BP', 'Kho', code, 'Máy', 'Cái', 3, '01 - Đang sử dụng', 'giữ', holder];
    const book = [header, row('A1', 'nv001 - Tên NV001'), row('A2', 'NV002'), row('A3', '')];
    for (const p of ['6711', '6712']) expect((await jsonReq('PUT', `/admin/books/${p}/1226`, { values: book }, auth)).status).toBe(200);
    await store.upsertAssetMedia(['A1', 'A2'].map(asset_code => ({ asset_code, image_url: '/x', caption: null, updated_at: 1 })));

    const get = (path: string, who: Record<string, string>) => jsonReq('GET', '/inventory' + path, undefined, who);
    const codes = async (who: Record<string, string>, period = '1226') =>
      (await get(`/6711/${period}/data?portal=1`, who)).data.values.slice(1).map((r: string[]) => r[4]);
    expect(await codes(old)).toEqual(['A1']);
    expect(await codes(staff)).toEqual(['A2']);
    expect(await codes(hcns)).toEqual(['A1', 'A2', 'A3']);
    expect(await codes(auth)).toEqual(['A1', 'A2', 'A3']);
    expect((await get('/6712/1226/data', hcns)).status).toBe(403);
    expect((await get('/periods', hcns)).data.periods).toMatchObject([{ plant: '6711', book_rows: 3 }]);
    expect(Object.keys((await get('/media', staff)).data.media)).toEqual(['A2']);

    // A device that still holds the full book must download the filtered one.
    const full = (await get('/6711/1226/data', hcns)).headers.get('ETag')!;
    const held = (who: Record<string, string>, tag: string) => jsonReq('GET', '/inventory/6711/1226/data', undefined, { ...who, 'If-None-Match': tag });
    expect((await held(staff, full)).status).toBe(200);
    expect((await held(old, (await held(staff, full)).headers.get('ETag')!)).status).toBe(200);
    expect((await held(hcns, full)).status).toBe(304);

    // Scans: the user's own ones stay on the scanner, the portal follows the holder.
    const scan = (code: string, n: number) => ({ transaction_id: `PDA-20261229100000-00000${n}`, document: 'D1', department_code: 'BP',
      department_name: 'Kho', asset_code: code, asset_name: 'Máy', unit: 'Cái', book_quantity: 0, counted_quantity: 1,
      status: '03 - Thất lạc', performed_date: '29/12/2026', performed_time: '10:00:00', device: 'PDA' });
    expect((await jsonReq('POST', '/inventory/6711/1226/records', { records: [scan('A1', 1), scan('A2', 2)] }, staff)).status).toBe(200);
    expect((await store.listInventoryRows('6711', '1226')).map(r => r.cells[7])).toEqual([3, 3]);
    const scans = async (who: Record<string, string>, query = '') =>
      (await get('/6711/1226/records?layout=2' + query, who)).data.values.slice(1).map((r: string[]) => r[4]);
    expect(await scans(staff)).toEqual(['A1', 'A2']);
    expect(await scans(staff, '&portal=1')).toEqual(['A2']);
    expect(await scans(old)).toEqual(['A1']);
    expect((await get('/periods', staff)).data.periods[0]).toMatchObject({ book_rows: 1, counted_rows: 1 });
    const mark = (n: number, who: Record<string, string>) =>
      jsonReq('POST', `/inventory/6711/1226/records/PDA-20261229100000-00000${n}/delete-mark`, { device: 'PDA' }, who);
    expect((await mark(2, old)).status).toBe(404);
    expect((await mark(2, staff)).status).toBe(200);

    // The export follows the same filter even when the right is granted.
    const { revision } = (await jsonReq('GET', '/admin/access', undefined, auth)).data;
    const { users } = (await jsonReq('GET', '/admin/users?q=NV003', undefined, auth)).data;
    await jsonReq('POST', '/admin/access', { revision, ids: [users[0].id], group: 'staff', overrides: { export: true } }, auth);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await (await app.request('/inventory/export?scope=period&period=1226', { headers: exporter })).arrayBuffer());
    expect(JSON.stringify(wb.worksheets.map(sheet => sheet.getSheetValues()))).not.toMatch(/"A[123]"/);

    const change = async (who: Record<string, string>, body: Record<string, unknown>) => jsonReq('POST', '/inventory/6711/1226/assets',
      { document: 'D1', assetCode: 'A1', version: (await store.getBook('6711', '1226'))!.updated_at, ...body }, who);
    const cells = async (code: string) => (await store.getBook('6711', '1226'))!.values.find(r => r[4] === code)!;
    const repair = (who: Record<string, string>, statusCode: string) => change(who, { operation: 'repair', statusCode });
    expect((await repair(old, '06')).status).toBe(403);
    expect((await repair(hcns, '06')).status).toBe(403);
    for (const code of ['03', '09']) expect((await repair(it, code)).status).toBe(400);
    expect((await repair(it, '06')).status).toBe(200);
    expect((await cells('A1')).slice(7)).toEqual([3, '06 - Đang sửa chữa', 'giữ', 'nv001 - Tên NV001', expect.stringMatching(/^\d\d\/\d\d\/\d{4} /)]);
    expect((await repair(it, '01')).status).toBe(200);
    expect((await repair(it, '08')).status).toBe(200);
    expect((await repair(it, '01')).data.error.code).toBe('asset_scrapped');
    expect((await jsonReq('GET', '/admin/audit?action=asset.repair', undefined, auth)).data.entries).toHaveLength(3);

    const edit = { operation: 'update', assetCode: 'A3', assetName: 'Máy', departmentCode: 'BP', unit: 'Cái', quantity: 3, statusCode: '01' };
    expect((await change(hcns, { ...edit, holder: 'khong-co' })).data.error.code).toBe('invalid_holder');
    expect((await change(hcns, { ...edit, holder: 'nv002' })).status).toBe(200);
    expect((await cells('A3'))[10]).toBe('NV002 - Tên NV002');
    expect(await codes(staff)).toEqual(['A2', 'A3']);
    // Granted extra rights, a user still cannot touch or hand out assets outside their own.
    const id = (await jsonReq('GET', '/admin/users?q=NV002', undefined, auth)).data.users[0].id;
    await jsonReq('POST', '/admin/access', { revision: revision + 1, ids: [id], group: 'staff', overrides: { create: true, update: true } }, auth);
    expect((await change(staff, { ...edit, assetCode: 'A1' })).status).toBe(409);
    expect((await change(staff, { ...edit, holder: 'NV001' })).status).toBe(403);
    expect((await change(staff, { ...edit, operation: 'create', assetCode: 'A4' })).status).toBe(200);
    expect(await codes(staff)).toEqual(['A2', 'A3', 'A4']);

    // The next period's file has no holder column: holders carry over.
    const plainBook = [header.slice(0, 9), row('A2', '', '0127').slice(0, 9), row('A9', '', '0127').slice(0, 9)];
    expect((await jsonReq('PUT', '/admin/books/6711/0127', { values: plainBook }, auth)).status).toBe(200);
    expect(await codes(staff, '0127')).toEqual(['A2']);
  });

  it('chia cấp quản lý theo công ty và theo nhân viên, bàn giao tài sản giữa hai người', async () => {
    const auth = { Authorization: 'Bearer ' + (await loginAs('admin', 'test-only-admin')).access_token };
    const plant = (company_code: string, code: string) => ({ company_code, company_name: company_code, plant: code, plant_name: code });
    await jsonReq('POST', '/admin/master-data', { plants: [plant('6710', '6711'), plant('6720', '6721'), plant('6730', '6731')],
      statuses: [{ code: '01', name: 'Đang sử dụng', default_quantity: 1 }], departments: [{ plant: '6711', code: 'BP', name: 'Kho' }] }, auth);
    const make = async (identifier: string, company_code = '6710') => {
      const { id } = (await jsonReq('POST', '/admin/users', { identifier, name: 'Tên ' + identifier, company_code, password: '1234' }, auth)).data.user;
      return { id, who: { Authorization: 'Bearer ' + (await loginAs(identifier, '1234', 'web')).access_token } };
    };
    const [a, b, d, other, lead, boss] = [await make('NV001'), await make('NV002'), await make('NV003'),
      await make('NV900', '6720'), await make('QLN1'), await make('QLCT1', '*')];
    const grant = async (id: string, body: Record<string, unknown>) => jsonReq('POST', '/admin/access',
      { revision: (await jsonReq('GET', '/admin/access', undefined, auth)).data.revision, ids: [id], overrides: {}, ...body }, auth);
    for (const { id } of [a, b, d]) await grant(id, { group: 'staff' });
    expect((await grant(lead.id, { group: 'lead', people: [other.id] })).data.error.code).toBe('invalid_people');
    expect((await grant(lead.id, { group: 'lead', people: [a.id, b.id] })).status).toBe(200);
    expect((await grant(boss.id, { group: 'director', plants: ['6710:6711', '6720:6721'] })).status).toBe(200);

    const header = ['Chứng từ', 'Kỳ', 'Mã BP', 'BP', 'Mã tài sản', 'Tên', 'ĐVT', 'SL', 'Trạng thái', 'Người quản lý', 'Người sử dụng'];
    const row = (code: string, holder: string, usedBy: string) => ['D1', '1226', 'BP', 'Kho', code, 'Máy', 'Cái', 1, '01 - Đang sử dụng', holder, usedBy];
    for (const p of ['6711', '6721', '6731']) {
      await jsonReq('PUT', `/admin/books/${p}/1226`, { values: [header, row('A1', 'NV001', 'NV001'), row('A2', 'NV003', 'NV002'), row('A3', 'NV003', ''), row('A4', '', '')] }, auth);
    }
    const book = async (who: Record<string, string>, held = '') => jsonReq('GET', '/inventory/6711/1226/data?portal=1', undefined, { ...who, ...(held && { 'If-None-Match': held }) });
    const codes = async (who: Record<string, string>) => (await book(who)).data.values.slice(1).map((r: string[]) => r[4]);
    // The person using a device sees it too; the team manager sees their people's assets only.
    expect(await codes(a.who)).toEqual(['A1']);
    expect(await codes(b.who)).toEqual(['A2']);
    expect(await codes(lead.who)).toEqual(['A1', 'A2']);
    expect(await codes(boss.who)).toEqual(['A1', 'A2', 'A3', 'A4']);
    expect((await jsonReq('GET', '/inventory/periods', undefined, boss.who)).data.companies.map((x: { company_code: string }) => x.company_code)).toEqual(['6710', '6720']);
    expect((await jsonReq('GET', '/inventory/6731/1226/data', undefined, boss.who)).status).toBe(403);
    const names = async (who: Record<string, string>) => (await jsonReq('GET', '/inventory/people', undefined, who)).data.people?.map((p: { identifier: string }) => p.identifier);
    expect(await names(lead.who)).toEqual(['NV001', 'NV002', 'QLN1']);
    expect(await names(boss.who)).toEqual(['NV001', 'NV002', 'NV003', 'NV900', 'QLCT1', 'QLN1']);
    expect((await jsonReq('GET', '/inventory/people', undefined, a.who)).status).toBe(403);

    // Changing who the manager looks after must not be hidden by a 304.
    const tag = (await book(lead.who)).headers.get('ETag')!;
    expect((await book(lead.who, tag)).status).toBe(304);
    await grant(lead.id, { group: 'lead', people: [a.id] });
    expect((await book(lead.who, tag)).status).toBe(200);
    expect(await codes(lead.who)).toEqual(['A1']);
    // Leaving people out keeps them.
    await grant(lead.id, { group: 'lead' });
    expect(await codes(lead.who)).toEqual(['A1']);
    await grant(lead.id, { group: 'lead', people: [a.id, b.id] });

    const version = async () => (await store.getBook('6711', '1226'))!.updated_at;
    const move = async (who: Record<string, string>, assetCodes: string[], to: Record<string, string>, v?: number) => jsonReq('POST', '/inventory/6711/1226/transfer',
      { version: v ?? await version(), assets: assetCodes.map(assetCode => ({ document: 'D1', assetCode })), ...to }, who);
    const people = async () => (await store.getBook('6711', '1226'))!.values.slice(1).map(r => [r[9], r[10]]);
    const before = await people();
    const stale = await version();
    expect((await move(a.who, ['A1'], { holder: 'NV002' })).status).toBe(403);
    expect((await move(lead.who, ['A1'], { holder: 'NV003' })).status).toBe(403);
    expect((await move(lead.who, ['A1', 'A3'], { holder: 'NV002' })).data.error.code).toBe('asset_not_unique');
    expect((await move(boss.who, ['A1'], { holder: 'NV900' })).data.error.code).toBe('invalid_holder');
    expect((await move(boss.who, ['A1'], {})).status).toBe(400);
    expect((await move(boss.who, ['A1'], { holder: 'nv001' })).data.error.code).toBe('nothing_to_transfer');
    expect(await people()).toEqual(before);

    expect((await move(lead.who, ['A1', 'A1'], { holder: 'nv002' })).data).toMatchObject({ moved: 1 });
    expect(await people()).toEqual([['NV002 - Tên NV002', 'NV001'], ...before.slice(1)]);
    expect((await move(boss.who, ['A1'], { holder: 'NV001' }, stale)).status).toBe(409);
    expect((await move(auth, ['A3', 'A4'], { holder: 'NV001', usedBy: 'NV002' })).data).toMatchObject({ moved: 2 });
    expect((await people()).slice(2)).toEqual([['NV001 - Tên NV001', 'NV002 - Tên NV002'], ['NV001 - Tên NV001', 'NV002 - Tên NV002']]);
    const log = (await jsonReq('GET', '/admin/audit?action=asset.transfer', undefined, auth)).data.entries;
    expect(log.map((e: { actor_identifier: string }) => e.actor_identifier)).toEqual(['admin', 'QLN1']);
    expect(log[1].detail).toMatchObject({ identifier: 'A1', moves: ['A1 (D1) người quản lý: NV001 → NV002 - Tên NV002'] });

    // Importing a book logs each person it changes, and the asset's page shows all of them.
    const file = (await store.getBook('6711', '1226'))!.values.map(r => [...r]);
    file[1]![9] = 'NV003'; file[2]![10] = '';
    expect((await jsonReq('PUT', '/admin/books/6711/1226', { values: file }, auth)).status).toBe(200);
    const upload = (await jsonReq('GET', '/admin/audit?action=book.uploaded&limit=1', undefined, auth)).data.entries[0];
    expect(upload.detail.moves).toEqual(['A1 (D1) người quản lý: NV002 - Tên NV002 → NV003', 'A2 (D1) người sử dụng: NV002 → chưa giao']);
    await jsonReq('PUT', '/admin/books/6711/1226', { values: file }, auth);
    expect((await jsonReq('GET', '/admin/audit?action=book.uploaded&limit=1', undefined, auth)).data.entries[0].detail.moves).toBeUndefined();
    // A new period is compared with the one before it.
    const next = file.map(r => [...r]); next[1]![9] = 'NV002';
    await jsonReq('PUT', '/admin/books/6711/0127', { values: next }, auth);
    const history = async (who: Record<string, string>, code: string, p = '6711/1226') => jsonReq('GET', `/inventory/${p}/history?document=D1&code=${code}`, undefined, who);
    const shown = (await history(boss.who, 'A1')).data.entries;
    expect(shown.map((e: { action: string; period: string; by: string; changes: { before: string; after: string }[] }) =>
      [e.action, e.period, e.by.split(' ')[0], e.changes.map(x => `${x.before}>${x.after}`).join()])).toEqual([
      ['book.uploaded', '0127', 'admin', 'NV003>NV002'],
      ['book.uploaded', '1226', 'admin', 'NV002 - Tên NV002>NV003'],
      ['asset.transfer', '1226', 'QLN1', 'NV001>NV002 - Tên NV002'],
      ['book.uploaded', '1226', 'admin', 'chưa giao>NV001,chưa giao>NV001'],
    ]);
    await jsonReq('POST', '/inventory/6711/1226/assets', { operation: 'update', version: await version(), document: 'D1', assetCode: 'A4',
      assetName: 'Máy', departmentCode: 'BP', unit: 'Cái', quantity: 1, statusCode: '01', holder: 'NV003' }, auth);
    expect((await history(auth, 'A4')).data.entries[0]).toMatchObject({ action: 'asset.update', changes: [{ role: 'người quản lý', after: 'NV003 - Tên NV003' }] });
    // Only for assets the person can see.
    expect((await history(b.who, 'A3')).status).toBe(200);
    expect((await history(b.who, 'A1')).status).toBe(404);
    expect((await history(boss.who, 'A1', '6731/1226')).status).toBe(403);

    // A deleted person leaves the team without breaking the manager's access.
    await jsonReq('DELETE', '/admin/users/' + a.id, undefined, auth);
    expect(await names(lead.who)).toEqual(['NV002', 'QLN1']);
  });

  it('thêm, đổi tên, xóa chức danh và chặn xóa chức danh đang dùng', async () => {
    const auth = { Authorization: 'Bearer ' + (await loginAs('admin', 'test-only-admin')).access_token };
    const { id } = (await jsonReq('POST', '/admin/users', { identifier: 'NV900', name: 'Test', password: '1234' }, auth)).data.user;
    const policy = async () => (await jsonReq('GET', '/admin/access', undefined, auth)).data;
    const save = async (change: (p: any) => void) => { const p = await policy(); change(p); return jsonReq('POST', '/admin/access', p, auth); };
    expect((await save(p => { p.groups.kho = ['view']; p.names.kho = 'Thủ kho'; })).status).toBe(200);
    await assign(auth, id, 'kho');
    expect((await save(p => { p.names.kho = 'Nhân viên'; })).data.error.code).toBe('invalid_titles');
    expect((await save(p => { delete p.groups.staff; delete p.names.staff; })).data.error.code).toBe('invalid_titles');
    expect((await save(p => { delete p.groups.kho; delete p.names.kho; })).data.error.code).toBe('title_in_use');
    await assign(auth, id, 'staff');
    // Removing built-in titles must not bring them back through the old-policy upgrade.
    expect((await save(p => { for (const g of ['kho', 'director', 'it']) { delete p.groups[g]; delete p.names[g]; } })).status).toBe(200);
    expect(Object.keys((await policy()).groups).sort()).toEqual(['lead', 'legacy', 'manager', 'specialist', 'staff']);
    const gone = await jsonReq('POST', '/admin/access', { revision: (await policy()).revision, ids: [id], group: 'it', overrides: {} }, auth);
    expect(gone.status).toBe(400);
  });

  it('nâng cấp ma trận đã lưu trước khi có nhóm IT, không mở thêm quyền xem cho nhân viên', async () => {
    const saved = { since: 1, users: {}, groups: { staff: ['view', 'count'], specialist: ['view'], manager: ['view', 'update'], legacy: ['view', 'update'] } };
    await store.savePolicy(0, saved, 'x', {});
    const { groups } = await accessPolicy(store);
    expect(groups).toEqual({ ...saved.groups, specialist: ['view', 'view_all'],
      manager: ['view', 'update', 'view_all', 'transfer'], it: ['view', 'view_all', 'repair'], lead: ['view', 'transfer', 'count'],
      director: expect.arrayContaining(['view_all', 'transfer', 'export']) });
    await store.savePolicy(1, { ...saved, groups: { ...groups, manager: ['view'] } }, 'x', {});
    expect((await accessPolicy(store)).groups.manager).toEqual(['view']);
  });

  it('nạp mock theo kiểu bổ sung: giữ dữ liệu cũ, chạy lại không nhân đôi, dừng khi có nhà máy lạ', async () => {
    const admin = await loginAs('admin', 'test-only-admin');
    const old = ['D1', '1226', 'KV01', 'Kho cũ', 'TS-CU', 'Máy cũ', 'Cái', 9, '01 - Đang sử dụng', 'giữ nguyên'];
    await store.insertBook({ plant: '6711', period: '1226', etag: 'x', row_count: 1, updated_by: null, updated_at: 1,
      values: [['Chứng từ', '', '', '', 'Mã tài sản'], old] });
    expect(await seed(store, admin.user.id, ['laptop.jpg', 'laptop-1.jpg'])).toMatchObject({ users: 130 });
    const snapshot = async () => [await store.getBook('6711', '1226'), await store.listReportSummaries(), (await store.latestPolicy())?.id];
    const first = await snapshot();
    const book = (first[0] as InventoryBookRow).values;
    expect(book).toHaveLength(152);
    expect(book[1]!.slice(0, 10)).toEqual(old);
    expect(await seed(store, admin.user.id, [])).toMatchObject({ users: 0 });
    expect(await snapshot()).toEqual(first);

    const staff = { Authorization: 'Bearer ' + (await loginAs('NV671101', '1234', 'web')).access_token };
    const mine = (await jsonReq('GET', '/inventory/6711/1226/data?portal=1', undefined, staff)).data.values;
    expect(mine.length).toBeGreaterThan(1);
    expect(mine.length).toBeLessThan(40);
    const plantsOf = async (identifier: string) => {
      const who = { Authorization: 'Bearer ' + (await loginAs(identifier, '1234', 'web')).access_token };
      return [...new Set((await jsonReq('GET', '/inventory/periods', undefined, who)).data.periods.map((p: { plant: string }) => p.plant))].sort();
    };
    expect(await plantsOf('QLCT01')).toEqual(['6711', '6712', '6713', '6721', '6722']);
    expect(await plantsOf('QLN6711')).toEqual(['6711']);
    const master = (await store.getMasterData())!;
    await store.saveMasterData({ ...master, plants: [...master.plants, { ...master.plants[0]!, plant: '9999' }] }, admin.user.id, Date.now() + 9);
    await expect(seed(store, admin.user.id, [])).rejects.toThrow('9999');
  });

  it('returns empty periods list before master data is uploaded', async () => {
    const admin = await loginAs('admin', 'test-only-admin');
    const res = await jsonReq('GET', '/inventory/periods', undefined, { Authorization: `Bearer ${admin.access_token}` });
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ periods: [], companies: [], rights: expect.arrayContaining(['view']) });
  });

  it('publishes, serves, updates and deletes local APK releases', async () => {
    const admin = await loginAs('admin', 'test-only-admin');
    const auth = { Authorization: `Bearer ${admin.access_token}` };
    const payload = Buffer.from('fake-apk-bytes-123');
    const sha = sha256Hex(payload);

    const up = await app.request(
      `/admin/app-releases?version=1.0.0&build=10&sha256=${sha}&mandatory=false&notes=Initial`,
      { method: 'POST', headers: { ...auth, 'Content-Type': 'application/vnd.android.package-archive' }, body: payload },
    );
    expect(up.status).toBe(201);

    const ver = await jsonReq('GET', '/app/version');
    expect(ver.status).toBe(200);
    expect(ver.data.latest.build).toBe(10);

    const dl = await app.request('/app/download/casla-kiemke-1.0.0-10.apk');
    expect(dl.status).toBe(200);
    expect(Buffer.from(await dl.arrayBuffer())).toEqual(payload);

    const del = await jsonReq('DELETE', '/admin/app-releases/10', undefined, auth);
    expect(del.status).toBe(200);

    // Retired build cannot be re-published
    const upAgain = await app.request('/admin/app-releases?version=1.0.0&build=10', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/vnd.android.package-archive' },
      body: payload,
    });
    expect(upAgain.status).toBe(409);
  });
});
