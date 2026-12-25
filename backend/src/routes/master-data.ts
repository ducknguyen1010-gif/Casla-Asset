import { Hono } from 'hono';
import { changeEntry, masterBodySchema, type MasterData } from '../inventory/master';
import { cellText } from '../inventory/files';
import type { Store } from '../lib/store';
import { accessPolicy } from '../lib/access';
import { ApiError, readJson } from '../lib/http';
import type { AppEnv } from '../types';

export const masterDataAdmin = new Hono<AppEnv>();

const inUse = (message: string) => new ApiError(409, 'master_in_use', message);
const statusKey = (value: string) => /^\d$/.test(value) ? '0' + value : value;

async function checkRemovals(db: Store, before: MasterData, after: MasterData) {
  const plants = new Set(after.plants.map(p => p.plant));
  const removedPlants = before.plants.filter(p => !plants.has(p.plant));
  if (removedPlants.length) {
    const { users } = await accessPolicy(db);
    for (const { plant, company_code } of removedPlants) {
      if (after.departments.some(d => d.plant === plant)) throw inUse(`Nhà máy ${plant} vẫn còn bộ phận sử dụng.`);
      if (await db.hasPlantInventory(plant)) throw inUse(`Nhà máy ${plant} đã có sổ hoặc giao dịch kiểm kê.`);
      if (Object.values(users).some(user => user.plants?.includes(company_code + ':' + plant))) {
        throw inUse(`Hãy thu hồi quyền đã gán cho nhà máy ${plant} trước khi xóa.`);
      }
    }
  }

  const departments = new Set(before.departments.map(d => d.plant + ':' + d.code));
  for (const d of after.departments) departments.delete(d.plant + ':' + d.code);
  const statuses = new Set(before.statuses.map(s => s.code));
  for (const s of after.statuses) statuses.delete(s.code);
  if (!departments.size && !statuses.size) return;

  const codes = new Map([...statuses].map(code => [statusKey(code), code]));
  const plant = !statuses.size && departments.size === 1 ? [...departments][0]!.split(':')[0] : undefined;
  for await (const ref of db.masterReferences(plant)) {
    const asset = cellText(ref.asset);
    if (!asset) continue;
    const dept = cellText(ref.department);
    const label = cellText(ref.status);
    const separator = label.includes(' - ') ? ' - ' : '-';
    const code = codes.get(statusKey(label)) ?? codes.get(statusKey(label.split(separator, 1)[0]!.trim()));
    const item = departments.has(ref.plant + ':' + dept) ? `bộ phận ${dept}` : code ? `trạng thái ${code}` : null;
    if (item) throw inUse(`Không thể xóa ${item}. Tài sản ${asset} tại nhà máy ${ref.plant}, kỳ ${ref.period} đang sử dụng mục này.`);
  }
}

masterDataAdmin.get('/', async (c) => {
  const row = await c.get('db').getMasterData();
  return c.json(
    {
      plants: row?.plants ?? null,
      statuses: row?.statuses ?? null,
      departments: row?.departments ?? null,
      updated_at: row?.updated_at ?? null,
      updated_by: row?.updated_by ?? null,
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
});

masterDataAdmin.post('/', async (c) => {
  const input = await readJson(c, masterBodySchema);
  const db = c.get('db');
  const actor = c.get('auth').sub;
  const current = await db.getMasterData();
  const version = current?.updated_at ?? null;
  const conflict = () => new ApiError(409, 'master_conflict', 'Danh mục vừa thay đổi. Hãy tải lại trước khi lưu.');
  if (input.updated_at !== undefined && input.updated_at !== version) throw conflict();
  if (input.kind && input.action !== 'create' && input.updated_at === undefined) throw conflict();
  const data = input.kind ? changeEntry(current, input) : input;
  if (current && (!input.kind || input.action === 'delete')) await checkRemovals(db, current, data);
  const now = Math.max(Date.now(), (version ?? 0) + 1);
  if (!await db.saveMasterData(data, actor, now, version)) throw conflict();
  await db.writeAudit({
    actorUserId: actor,
    action: 'master_data.updated',
    targetType: 'master_data',
    targetId: '1',
    detail: { plants: data.plants.length, statuses: data.statuses.length, departments: data.departments.length,
      ...(input.kind && { kind: input.kind, action: input.action, entry: input.entry }) },
    now,
  });
  return c.json({ ok: true, plants: data.plants.length, statuses: data.statuses.length, departments: data.departments.length });
});
