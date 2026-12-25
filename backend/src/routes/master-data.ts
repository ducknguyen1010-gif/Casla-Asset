import { Hono } from 'hono';
import { masterBodySchema } from '../inventory/master';
import { readJson } from '../lib/http';
import type { AppEnv } from '../types';

export const masterDataAdmin = new Hono<AppEnv>();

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
  const data = await readJson(c, masterBodySchema);
  const db = c.get('db');
  const actor = c.get('auth').sub;
  const now = Date.now();
  await db.saveMasterData(data, actor, now);
  await db.writeAudit({
    actorUserId: actor,
    action: 'master_data.updated',
    targetType: 'master_data',
    targetId: '1',
    detail: { plants: data.plants.length, statuses: data.statuses.length, departments: data.departments.length },
    now,
  });
  return c.json({ ok: true, plants: data.plants.length, statuses: data.statuses.length, departments: data.departments.length });
});
