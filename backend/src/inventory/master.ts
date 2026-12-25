import { z } from 'zod';
import { ApiError } from '../lib/http';
import { COMPANY_PATTERN, MASTER_FILE, PLANT_PATTERN, cellText } from './files';

export interface Plant {
  company_code: string;
  company_name: string;
  plant: string;
  plant_name: string;
}

export interface Status {
  code: string;
  name: string;
  default_quantity: number | null;
}

export interface Department {
  plant: string;
  code: string;
  name: string;
}

export interface MasterData {
  plants: Plant[];
  statuses: Status[];
  departments: Department[];
}

export const MAX_PLANTS = 500;
export const MAX_STATUSES = 100;
export const MAX_DEPARTMENTS = 5000;

const text = (max: number) => z.string().max(400).transform(cellText).pipe(z.string().min(1).max(max));
const name = text(100);

const plantSchema = z.object({
  company_code: text(10).pipe(z.string().regex(COMPANY_PATTERN)),
  company_name: name,
  plant: text(4).pipe(z.string().regex(PLANT_PATTERN)),
  plant_name: name,
});

const statusSchema = z.object({
  code: text(10),
  name,
  default_quantity: z.number().int().min(-1_000_000).max(1_000_000).nullable().default(null),
});

const reportText = (max: number) => text(max).refine((value) => !/^[=+\-@]/.test(value), 'must not start with =, +, - or @');
const departmentSchema = z.object({
  plant: text(4).pipe(z.string().regex(PLANT_PATTERN)),
  code: reportText(30),
  name: reportText(100),
});

function unique<T>(items: T[], key: (item: T) => string): boolean {
  return new Set(items.map(key)).size === items.length;
}

const uploadSchema = z.object({
  updated_at: z.number().int().nonnegative().nullable().optional(),
  plants: z
    .array(plantSchema)
    .min(1)
    .max(MAX_PLANTS)
    .refine((plants) => unique(plants, (entry) => entry.plant), 'A plant is listed twice.'),
  statuses: z
    .array(statusSchema)
    .min(1)
    .max(MAX_STATUSES)
    .refine((statuses) => unique(statuses, (entry) => entry.code), 'A status code is listed twice.'),
  departments: z
    .array(departmentSchema)
    .max(MAX_DEPARTMENTS)
    .refine((departments) => unique(departments, (entry) => `${entry.plant}|${entry.code}`), 'A department is listed twice for a plant.')
    .default([]),
});

const operation = {
  action: z.enum(['create', 'edit', 'delete']).default('create'),
  updated_at: z.number().int().nonnegative().optional(),
};
const entrySchema = z.discriminatedUnion('kind', [
  z.object({ ...operation, kind: z.literal('plants'), entry: plantSchema }),
  z.object({ ...operation, kind: z.literal('statuses'), entry: statusSchema }),
  z.object({ ...operation, kind: z.literal('departments'), entry: departmentSchema }),
]);

export const masterBodySchema = z.union([entrySchema, uploadSchema.extend({
  kind: z.never().optional(), action: z.never().optional(),
})]);

export function changeEntry(current: MasterData | null, input: z.output<typeof entrySchema>): MasterData {
  const data = current ?? { plants: [], statuses: [], departments: [] };
  const { kind, entry, action } = input;
  function change<T>(rows: T[], row: T, matches: (value: T) => boolean, limit: number): T[] {
    const index = rows.findIndex(matches);
    if (action === 'create') {
      if (index >= 0) throw new ApiError(409, 'master_duplicate', 'Mã đã tồn tại trong danh mục này.');
      if (rows.length >= limit) throw new ApiError(400, 'master_full', 'Danh mục đã đạt số dòng tối đa.');
      return [...rows, row];
    }
    if (index < 0) throw new ApiError(404, 'master_missing', 'Không tìm thấy mục cần sửa hoặc xóa.');
    const result = rows.slice();
    if (action === 'delete') result.splice(index, 1);
    else result[index] = row;
    return result;
  }
  if (kind === 'plants') {
    return { ...data, plants: change(data.plants, entry, p => p.plant === entry.plant &&
      (action === 'create' || p.company_code === entry.company_code), MAX_PLANTS) };
  }
  if (kind === 'statuses') {
    return { ...data, statuses: change(data.statuses, entry, s => s.code === entry.code, MAX_STATUSES) };
  }
  if (action !== 'delete' && !data.plants.some(p => p.plant === entry.plant)) throw plantNotFound();
  return { ...data, departments: change(data.departments, entry,
    d => d.plant === entry.plant && d.code === entry.code, MAX_DEPARTMENTS) };
}

export const masterNotFound = () =>
  new ApiError(404, 'file_not_found', `Chưa tải danh mục (${MASTER_FILE}).`, { file: MASTER_FILE });

export const plantForbidden = () =>
  new ApiError(403, 'forbidden', 'Your account is not assigned to this plant.');

export const plantNotFound = () =>
  new ApiError(404, 'plant_not_found', 'Plant is not listed in the master data.');
