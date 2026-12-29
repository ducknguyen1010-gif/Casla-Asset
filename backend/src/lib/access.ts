import { z } from 'zod';
import type { UserRow } from '../types';
import type { Store } from './store';
import { ApiError, readJson } from './http';
import { uuidSchema } from './validation';
import type { AppEnv } from '../types';
import type { Context } from 'hono';

const right = z.enum(['view', 'view_all', 'create', 'update', 'transfer', 'archive', 'repair', 'print', 'export', 'count']);
export type Right = z.infer<typeof right>;
const group = z.string().regex(/^[a-z][a-z0-9]{0,29}$/);
const matrix = z.record(group, z.array(right).max(right.options.length));
const names = z.record(group, z.string().trim().min(1).max(60));
// Accounts without an assignment fall back to these two, so they cannot be removed.
const FIXED = ['staff', 'legacy'];
const DEFAULT_NAMES: Record<string, string> = { staff: 'Nhân viên', specialist: 'Chuyên viên', lead: 'Quản lý nhóm',
  manager: 'Quản lý nhà máy', director: 'Quản lý công ty', it: 'IT', legacy: 'Chưa gán' };
const assignment = z.object({
  group,
  overrides: z.partialRecord(right, z.boolean()),
  plants: z.array(z.string().regex(/^[A-Z0-9]{1,10}:[A-Z0-9]{4}$/)).nullable(),
  // User ids whose assets this person also sees. Only matters without view_all.
  people: z.array(uuidSchema).max(200).optional(),
}).strict();
const policy = z.object({
  since: z.number(), groups: matrix, names: names.optional(), users: z.record(uuidSchema, assignment),
});
const change = z.union([
  z.object({ revision: z.number(), groups: matrix, names: names.optional() }).strict(),
  z.object({ revision: z.number(), ids: z.array(uuidSchema).min(1),
    group, overrides: assignment.shape.overrides, plants: assignment.shape.plants.optional(), people: assignment.shape.people }).strict(),
]);

/** Fills in what a policy saved by an earlier version lacks. */
function upgrade(saved: unknown) {
  const old = saved as { groups: Record<string, string[]>; names?: unknown };
  // A policy with names may have had titles removed on purpose.
  if (!old?.groups || old.names || old.groups.director) return saved;
  const groups = { ...old.groups };
  // Without the IT group it predates view_all: only asset managers keep the whole-plant view.
  if (!groups.it) {
    groups.it = ['view', 'view_all', 'repair'];
    for (const key of ['specialist', 'manager']) groups[key] = [...groups[key] ?? [], 'view_all'];
  }
  // Whoever could already change any holder one by one may also transfer in bulk.
  for (const key of ['specialist', 'manager']) {
    if (['update', 'view_all'].every(r => groups[key]?.includes(r))) groups[key] = [...groups[key]!, 'transfer'];
  }
  return { ...old, groups: { ...groups, lead: ['view', 'transfer', 'count'],
    director: ['view', 'view_all', 'create', 'update', 'transfer', 'archive', 'print', 'export', 'count'] } };
}

export async function accessPolicy(db: Store) {
  const entry = await db.latestPolicy();
  const data = policy.parse(upgrade(entry ? entry.policy : {
    since: 0, users: {}, groups: {
      staff: ['view', 'count'],
      specialist: ['view', 'count', 'create', 'update', 'print'],
      manager: ['view', 'create', 'update', 'archive', 'print', 'export', 'count'],
      legacy: ['view', 'create', 'update', 'archive', 'print', 'export', 'count'],
    },
  }));
  return { revision: entry?.id ?? 0, ...data, names: titleNames(data.groups, data.names) };
}

function titleNames(groups: Record<string, unknown>, saved: Record<string, string> = {}) {
  return Object.fromEntries(Object.keys(groups).map(id => [id, saved[id] ?? DEFAULT_NAMES[id] ?? id]));
}

export function accessFor(user: UserRow, data: Awaited<ReturnType<typeof accessPolicy>>) {
  const settings = data.users[user.id] ?? {
    group: data.since && user.created_at >= data.since ? 'staff' as const : 'legacy' as const,
    overrides: {}, plants: null,
  };
  if (user.role === 'admin') return { ...settings, plants: null, rights: right.options };
  const rights = right.options.filter(key => settings.overrides[key] ?? data.groups[settings.group]?.includes(key));
  return { ...settings, rights: rights.includes('view') ? rights : [] };
}

export async function saveAccess(c: Context<AppEnv>) {
  const input = await readJson(c, change);
  const db = c.get('db');
  const conflict = () => new ApiError(409, 'access_conflict', 'Reload permissions before saving.');
  const { revision, ...data } = await accessPolicy(db);
  if (revision !== input.revision) throw conflict();
  const names: string[] = [];
  let peopleNames: string | undefined;
  if ('groups' in input) {
    const next = titleNames(input.groups, { ...data.names, ...input.names });
    const labels = Object.values(next).map(n => n.toLocaleLowerCase('vi'));
    if (labels.length > 50 || new Set(labels).size !== labels.length || FIXED.some(id => !Object.hasOwn(input.groups, id))) {
      throw new ApiError(400, 'invalid_titles', 'Tên chức danh bị trùng, quá 50 chức danh hoặc thiếu chức danh mặc định.');
    }
    const orphans = Object.keys(data.users).filter(id => !Object.hasOwn(input.groups, data.users[id]!.group));
    const holders = await db.accessTargets(orphans);
    if (holders.length) {
      throw new ApiError(409, 'title_in_use', `Chức danh còn người dùng: ${holders.slice(0, 10).map(u => u.identifier).join(', ')}${
        holders.length > 10 ? ` và ${holders.length - 10} người khác` : ''}.`);
    }
    // Deleted accounts may be restored later: leave them with the least access.
    for (const id of orphans) data.users[id] = { ...data.users[id]!, group: 'staff', overrides: {} };
    data.groups = input.groups;
    data.names = next;
  } else {
    if (!Object.hasOwn(data.groups, input.group)) throw new ApiError(400, 'invalid_request', 'Unknown title.');
    const master = input.plants ? await db.getMasterData() : null;
    const valid = new Set(master?.plants.map(p => p.company_code + ':' + p.plant));
    if (input.plants?.some(p => !valid.has(p))) throw new ApiError(400, 'invalid_request', 'Unknown plant.');
    const ids = [...new Set(input.ids)];
    const people = [...new Set(input.people)];
    const [users, team] = await Promise.all([db.accessTargets(ids), db.accessTargets(people)]);
    if (users.length !== ids.length) throw conflict();
    if (team.length !== people.length) throw new ApiError(400, 'invalid_people', 'Có nhân viên đã bị xóa. Hãy chọn lại.');
    if (input.people) peopleNames = team.map(p => p.identifier).join(', ');
    for (const user of users) {
      const id = user.id;
      names.push(user.identifier);
      if (input.plants?.some(p => user.company_code !== '*' && !p.startsWith(user.company_code + ':'))) {
        throw new ApiError(400, 'invalid_request', 'Plant outside company.');
      }
      if (user.company_code !== '*' && team.some(p => p.company_code !== '*' && p.company_code !== user.company_code)) {
        throw new ApiError(400, 'invalid_people', 'Nhân viên được chọn phải cùng công ty với người quản lý.');
      }
      const kept = input.people ? people : data.users[id]?.people;
      data.users[id] = { group: input.group, overrides: input.overrides,
        plants: input.plants === undefined ? data.users[id]?.plants ?? null : input.plants,
        ...(kept?.length && { people: kept }) };
    }
  }
  if (!data.since) data.since = Date.now();
  const saved = await db.savePolicy(revision, data, c.get('auth').sub, {
    identifier: names.join(', ') || 'Ma trận chức danh', change: input, ...(peopleNames && { people: peopleNames }),
    ...('group' in input && { title: data.names[input.group] }),
  });
  if (!saved) throw conflict();
  return c.json({ ok: true });
}
