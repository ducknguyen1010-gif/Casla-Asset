import { SheetNotFoundError, readSheet } from 'read-excel-file/browser';
import type { MasterDepartment, MasterPlant, MasterStatus } from './api';

// Reads the plant, status and department lists out of accounting's Master Data.xlsx. The limits here
// are the server's (backend/src/inventory/master.ts); the server checks them again.

export const SHEET_PLANTS = 'DM Plant';
export const SHEET_STATUSES = 'DM Trạng thái';
export const MAX_PLANTS = 500;
export const SHEET_DEPARTMENTS = 'BP sử dụng';
export const MAX_STATUSES = 100;
export const MAX_DEPARTMENTS = 5000;

const PLANT_PATTERN = /^[0-9A-Z]{4}$/;
const COMPANY_PATTERN = /^[0-9A-Z]{1,10}$/;
const MAX_NAME = 100;
const MAX_STATUS_CODE = 10;
const MAX_QUANTITY = 1_000_000;
const MAX_DEPARTMENT_CODE = 30;
/** A department goes into cells of the report, so it must not read as a formula there. */
const FORMULA_START = /^[=+\-@]/;

export interface ParsedMaster {
  plants: MasterPlant[];
  statuses: MasterStatus[];
  departments: MasterDepartment[];
  /** Problems of single rows, each naming its sheet and line. Nothing is sent while there are any. */
  errors: string[];
  /** Set when the file as a whole cannot be used. */
  fileError?: string;
}

/**
 * A cell as text. Codes are numbers in some cells (6711) and text in others (671V), and the
 * file holds non-breaking spaces.
 */
const clean = (value: unknown) =>
  String(value ?? '')
    .normalize('NFC')
    .replace(/ /g, ' ')
    .trim();

const unusable = (fileError: string): ParsedMaster => ({ plants: [], statuses: [], departments: [], errors: [], fileError });

function nameError(label: string, value: string): string | null {
  if (value === '') return `thiếu ${label}`;
  if (value.length > MAX_NAME) return `${label} dài quá ${MAX_NAME} ký tự`;
  return null;
}

/**
 * Column C of "DM Trạng thái" ("SLKK"): the counted quantity the app proposes for the status.
 * A blank cell is a status without one.
 */
function defaultQuantity(value: unknown): { quantity: number | null; problem?: string } {
  const text = clean(value);
  if (text === '') return { quantity: null };
  const quantity = /^-?\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(quantity) || Math.abs(quantity) > MAX_QUANTITY) {
    return { quantity: null, problem: `SLKK "${text}" phải là số nguyên từ -${MAX_QUANTITY} đến ${MAX_QUANTITY} hoặc để trống` };
  }
  return { quantity };
}

/**
 * The three sheets as rows of cells, header row first: "DM Plant" has company code, company
 * name, plant, plant name in columns A to D; "DM Trạng thái" has code, name and the default
 * counted quantity (SLKK, may be absent) in A to C; "BP sử dụng" has plant, department code
 * and department name in A to C.
 */
export function parseMasterTables(plantRows: unknown[][], statusRows: unknown[][], departmentRows: unknown[][]): ParsedMaster {
  if ((plantRows[0]?.length ?? 0) < 4) {
    return unusable(`Sheet "${SHEET_PLANTS}" phải có dòng tiêu đề với 4 cột: Company Code, Tên công ty, Mã Plant, Tên plant.`);
  }
  if ((statusRows[0]?.length ?? 0) < 2) {
    return unusable(`Sheet "${SHEET_STATUSES}" phải có dòng tiêu đề với các cột: Mã TT, Tên TT, SLKK.`);
  }
  if ((departmentRows[0]?.length ?? 0) < 3) {
    return unusable(`Sheet "${SHEET_DEPARTMENTS}" phải có dòng tiêu đề với 3 cột: Plant, Mã BP, BP sử dụng.`);
  }

  const errors: string[] = [];
  const plants: MasterPlant[] = [];
  const plantLine = new Map<string, number>();
  plantRows.slice(1).forEach((raw, index) => {
    const line = index + 2;
    const [company_code = '', company_name = '', plant = '', plant_name = ''] = raw.slice(0, 4).map(clean);
    // A row without a plant is a blank or a note, as the Worker treated it when it read the file.
    if (plant === '') return;
    const problems: string[] = [];
    if (!PLANT_PATTERN.test(plant)) problems.push(`mã plant "${plant}" phải gồm đúng 4 ký tự chữ in hoa hoặc số`);
    else if (plantLine.has(plant)) problems.push(`trùng mã plant ${plant} với dòng ${plantLine.get(plant)}`);
    else plantLine.set(plant, line);
    if (!COMPANY_PATTERN.test(company_code)) problems.push(`company code "${company_code}" phải gồm 1-10 ký tự chữ in hoa hoặc số`);
    for (const problem of [nameError('tên công ty', company_name), nameError('tên plant', plant_name)]) {
      if (problem) problems.push(problem);
    }
    if (problems.length > 0) errors.push(`${SHEET_PLANTS}, dòng ${line}: ${problems.join('; ')}`);
    plants.push({ company_code, company_name, plant, plant_name });
  });

  const statuses: MasterStatus[] = [];
  const statusLine = new Map<string, number>();
  statusRows.slice(1).forEach((raw, index) => {
    const line = index + 2;
    const [code = '', name = ''] = raw.slice(0, 2).map(clean);
    if (code === '') return;
    const problems: string[] = [];
    if (code.length > MAX_STATUS_CODE) problems.push(`mã trạng thái dài quá ${MAX_STATUS_CODE} ký tự`);
    else if (statusLine.has(code)) problems.push(`trùng mã trạng thái ${code} với dòng ${statusLine.get(code)}`);
    else statusLine.set(code, line);
    const problem = nameError('tên trạng thái', name);
    if (problem) problems.push(problem);
    const slkk = defaultQuantity(raw[2]);
    if (slkk.problem) problems.push(slkk.problem);
    if (problems.length > 0) errors.push(`${SHEET_STATUSES}, dòng ${line}: ${problems.join('; ')}`);
    statuses.push({ code, name, default_quantity: slkk.quantity });
  });

  const departments: MasterDepartment[] = [];
  const departmentLine = new Map<string, number>();
  departmentRows.slice(1).forEach((raw, index) => {
    const line = index + 2;
    const [plant = '', code = '', name = ''] = raw.slice(0, 3).map(clean);
    if (code === '') return;
    const problems: string[] = [];
    const key = `${plant}|${code}`;
    if (!PLANT_PATTERN.test(plant)) problems.push(`mã plant "${plant}" phải gồm đúng 4 ký tự chữ in hoa hoặc số`);
    else if (!plantLine.has(plant)) problems.push(`plant ${plant} không có trong sheet "${SHEET_PLANTS}"`);
    else if (departmentLine.has(key)) problems.push(`trùng mã bộ phận ${code} của plant ${plant} với dòng ${departmentLine.get(key)}`);
    else departmentLine.set(key, line);
    if (code.length > MAX_DEPARTMENT_CODE) problems.push(`mã bộ phận dài quá ${MAX_DEPARTMENT_CODE} ký tự`);
    if (FORMULA_START.test(code)) problems.push('mã bộ phận không được bắt đầu bằng =, +, - hoặc @');
    const problem = nameError('tên bộ phận', name);
    if (problem) problems.push(problem);
    if (FORMULA_START.test(name)) problems.push('tên bộ phận không được bắt đầu bằng =, +, - hoặc @');
    if (problems.length > 0) errors.push(`${SHEET_DEPARTMENTS}, dòng ${line}: ${problems.join('; ')}`);
    departments.push({ plant, code, name });
  });

  if (plants.length === 0) return unusable(`Sheet "${SHEET_PLANTS}" không có dòng plant nào.`);
  if (statuses.length === 0) return unusable(`Sheet "${SHEET_STATUSES}" không có dòng trạng thái nào.`);
  if (plants.length > MAX_PLANTS) return unusable(`Sheet "${SHEET_PLANTS}" có ${plants.length} plant, vượt giới hạn ${MAX_PLANTS}.`);
  if (statuses.length > MAX_STATUSES) {
    return unusable(`Sheet "${SHEET_STATUSES}" có ${statuses.length} trạng thái, vượt giới hạn ${MAX_STATUSES}.`);
  }
  if (departments.length > MAX_DEPARTMENTS) {
    return unusable(`Sheet "${SHEET_DEPARTMENTS}" có ${departments.length} bộ phận, vượt giới hạn ${MAX_DEPARTMENTS}.`);
  }
  return { plants, statuses, departments, errors };
}

export async function parseMasterFile(file: File): Promise<ParsedMaster> {
  if (!/\.xlsx$/i.test(file.name)) return unusable('Chỉ nhận file .xlsx (file Master Data của P. Kế toán).');
  const read = async (sheet: string): Promise<unknown[][]> => (await readSheet(file, sheet)) as unknown[][];
  try {
    return parseMasterTables(await read(SHEET_PLANTS), await read(SHEET_STATUSES), await read(SHEET_DEPARTMENTS));
  } catch (failure) {
    if (failure instanceof SheetNotFoundError) return unusable(`File không có sheet "${String(failure.sheet)}".`);
    return unusable('Không đọc được file. Hãy kiểm tra file có đúng định dạng .xlsx và không bị hỏng.');
  }
}

export interface PlantDiff {
  added: MasterPlant[];
  /** Plants the stored list has and the new one does not: their users lose them. */
  removed: MasterPlant[];
  /** Plants of the new list whose company or names differ from the stored ones. */
  changed: MasterPlant[];
  /** Subset of `changed`: plants that move to another company, which changes who may use them. */
  moved: MasterPlant[];
}

export function diffPlants(stored: MasterPlant[] | null, next: MasterPlant[]): PlantDiff {
  const before = new Map((stored ?? []).map((entry) => [entry.plant, entry]));
  const after = new Set(next.map((entry) => entry.plant));
  const diff: PlantDiff = { added: [], removed: (stored ?? []).filter((entry) => !after.has(entry.plant)), changed: [], moved: [] };
  for (const entry of next) {
    const old = before.get(entry.plant);
    if (!old) diff.added.push(entry);
    else if (old.company_code !== entry.company_code) {
      diff.changed.push(entry);
      diff.moved.push(entry);
    } else if (old.company_name !== entry.company_name || old.plant_name !== entry.plant_name) diff.changed.push(entry);
  }
  return diff;
}

export interface DepartmentDiff {
  added: number;
  removed: number;
  renamed: number;
}

/** How the department list of a file differs from the stored one, by plant and code. */
export function diffDepartments(stored: MasterDepartment[] | null, next: MasterDepartment[]): DepartmentDiff {
  const key = (entry: MasterDepartment) => `${entry.plant}|${entry.code}`;
  const before = new Map((stored ?? []).map((entry) => [key(entry), entry.name]));
  const after = new Set(next.map(key));
  const diff: DepartmentDiff = { added: 0, removed: [...before.keys()].filter((entry) => !after.has(entry)).length, renamed: 0 };
  for (const entry of next) {
    const old = before.get(key(entry));
    if (old === undefined) diff.added += 1;
    else if (old !== entry.name) diff.renamed += 1;
  }
  return diff;
}
