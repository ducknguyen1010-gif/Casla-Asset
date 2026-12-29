import type { Assignment } from './api';
import type { SheetCell } from './bookFile';

export const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
export const personCode = (cell: unknown) => String(cell ?? '').split(' - ')[0]!.trim().toLowerCase();

export interface AssignRow {
  key: string; document: string; assetCode: string; name: string; department: string; holder: string; usedBy: string;
}

/** Book rows with their people. The person columns are found by title, as the server does. */
export function assignRows(values: SheetCell[][]): AssignRow[] {
  const titles = (values[0] ?? []).map(cell => plain(String(cell ?? '')).replace(/\s+/g, ' ').trim().replace(/^ma nguoi/, 'nguoi'));
  const text = (cell: unknown) => String(cell ?? '').trim();
  const find = (title: string) => titles.findIndex((name, i) => i >= 9 && name === title);
  const holder = find('nguoi quan ly');
  const user = find('nguoi su dung');
  return values.slice(1).filter(row => text(row[0]) && text(row[4])).map((row, index) => ({
    key: `${index}`, document: text(row[0]), assetCode: text(row[4]), name: text(row[5]), department: text(row[3]),
    holder: text(row[holder]), usedBy: text(row[user]),
  }));
}

/** Newest period first. Periods are MMYY. */
export const byNewest = (a: { plant: string; period: string }, b: { plant: string; period: string }) =>
  (b.period.slice(2) + b.period.slice(0, 2)).localeCompare(a.period.slice(2) + a.period.slice(0, 2)) || a.plant.localeCompare(b.plant);

/** Whether a person can open this plant, so an asset given to them is not invisible to them. */
export const reaches = (user: { company_code: string; access?: Pick<Assignment, 'plants'> }, plant: { company_code: string; plant: string }) =>
  (user.company_code === '*' || user.company_code === plant.company_code) &&
  (!user.access?.plants || user.access.plants.includes(`${plant.company_code}:${plant.plant}`));
