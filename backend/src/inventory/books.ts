import { z } from 'zod';
import { cellText, titleKey } from './files';
import { sha256Hex } from '../lib/password';
import type { AuditInput, InventoryBookRow, Store } from '../lib/store';
import { ApiError } from '../lib/http';

export type SheetCell = string | number;

const cellSchema = z.union([z.string().max(1000), z.number().finite()]);

// Imports accept at most 30 cells. The 31st is private and never sent to scanners.
export const isArchived = (row: SheetCell[]) => row[30] === 'DELETED';

// The header carries the whole-book mark. Data rows keep independent marks.
export function markArchived(row: SheetCell[], time: number, actor: string): SheetCell[] {
  return [...row, ...Array(30 - row.length).fill(''), 'DELETED', time, actor, row.length];
}

export function unmark(row: SheetCell[]) {
  return row.slice(0, typeof row[33] === 'number' ? row[33] : 30);
}

export const bookConflict = () => new ApiError(409, 'book_changed', 'Sổ đã thay đổi. Vui lòng tải lại dữ liệu.');

export function bookKey(row: SheetCell[]) {
  const doc = cellText(row[0]);
  const code = cellText(row[4]);
  return doc && code ? JSON.stringify([doc.replace(/\s+/g, ' '), code.replace(/\s+/g, ' ')]) : '';
}

// Optional columns found by title among cells 10 to 30, so the nine fixed columns never move.
export const HOLDER_TITLE = 'Người quản lý';
export const USER_TITLE = 'Người sử dụng';
export const STATUS_AT_TITLE = 'Ngày cập nhật trạng thái';

function namedColumn(header: SheetCell[], title: string) {
  return header.findIndex((cell, i) => i > 8 && i < 30 && titleKey(cell).replace(/^mã người/, 'người') === titleKey(title));
}

/** A person's cell is "NV001 - Họ tên" or only the user's identifier. */
export const personCode = (cell: unknown) => cellText(cell).split(' - ')[0]!.trim().toLowerCase();

/** Rows that one of these people manages or uses. */
export function belongsTo(header: SheetCell[], identifiers: string[]) {
  const columns = [HOLDER_TITLE, USER_TITLE].map(title => namedColumn(header, title)).filter(i => i > 0);
  const codes = new Set(identifiers.map(personCode));
  return (row: SheetCell[]) => columns.some(i => codes.has(personCode(row[i])));
}

export function getNamed(values: SheetCell[][], row: SheetCell[] | undefined, title: string) {
  return cellText(row?.[namedColumn(values[0]!, title)]);
}

/** Replaces the header and the row with copies: the caller may still need the originals to roll back. */
export function setNamed(values: SheetCell[][], index: number, title: string, value: string) {
  let column = namedColumn(values[0]!, title);
  if (column < 0) {
    if (!value) return;
    const free = (i: number) => values.every(row => !cellText((isArchived(row) ? unmark(row) : row)[i]));
    column = Array.from({ length: 21 }, (_, i) => i + 9).find(free) ?? -1;
    if (column < 0) throw new ApiError(409, 'book_full', `Sổ đã dùng hết 30 cột, không thêm được cột ${title}.`);
    values[0] = withCell(values[0]!, column, title);
  }
  values[index] = withCell(values[index]!, column, value);
}

function withCell(row: SheetCell[], column: number, value: string) {
  const next = [...row, ...Array<SheetCell>(Math.max(0, column - row.length)).fill('')];
  next[column] = value;
  return next;
}

/** An imported file without a person column keeps the people already known for the plant. */
export function carryPeople(values: SheetCell[][], source: SheetCell[][] | undefined) {
  if (!source) return;
  for (const title of [HOLDER_TITLE, USER_TITLE]) {
    if (namedColumn(values[0]!, title) > 0) continue;
    const known = new Map<string, string>();
    for (const row of source.slice(1)) {
      const person = getNamed(source, row, title);
      if (person) known.set(bookKey(row), person).set(cellText(row[4]), person);
    }
    for (let i = 1; i < values.length; i++) {
      const row = values[i]!;
      const person = known.get(bookKey(row)) ?? known.get(cellText(row[4]));
      if (person && !isArchived(row)) setNamed(values, i, title, person);
    }
  }
}

/** One line of the handover log. `parseMove` reads it back for an asset's history. */
export const moveText = (assetCode: string, document: string, title: string, before: string, after: string) =>
  `${assetCode} (${document}) ${title.toLowerCase()}: ${before || 'chưa giao'} → ${after || 'chưa giao'}`;

export function parseMove(text: string, assetCode: string) {
  const match = text.startsWith(`${assetCode} (`)
    && /^(.*?)\) (người quản lý|người sử dụng): (.*) → (.*)$/.exec(text.slice(assetCode.length + 2));
  return match ? { document: match[1]!, role: match[2]!, before: match[3]!, after: match[4]! } : null;
}

/** Who changed between the known book (or the previous period's) and an imported one. */
export function personMoves(values: SheetCell[][], source: SheetCell[][] | undefined): string[] {
  const moves: string[] = [];
  for (const title of [HOLDER_TITLE, USER_TITLE]) {
    const known = new Map<string, string>();
    for (const row of source?.slice(1) ?? []) {
      const person = getNamed(source!, row, title);
      known.set(bookKey(row), person);
      if (person || !known.has(cellText(row[4]))) known.set(cellText(row[4]), person);
    }
    for (const row of values.slice(1)) {
      if (!bookKey(row) || isArchived(row)) continue;
      const before = known.get(bookKey(row)) ?? known.get(cellText(row[4])) ?? '';
      const after = getNamed(values, row, title);
      if (personCode(before) !== personCode(after)) moves.push(moveText(cellText(row[4]), cellText(row[0]), title, before, after));
    }
  }
  return moves;
}

const plain = (value: unknown) => cellText(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
// Whole words: "chuyển" without its marks also contains "huy".
export const isScrapped = (status: unknown) => /\bhuy\b/.test(plain(status));
/** The states IT moves a device between: in use, under repair, scrapped. */
export const isRepairStatus = (status: unknown) => /\b(dang su dung|sua|huy)\b/.test(plain(status));

export async function commitBookChange(db: Store, book: InventoryBookRow, values: SheetCell[][],
  actor: string, now: number, audit: Pick<AuditInput, 'action' | 'targetType' | 'targetId' | 'detail'>) {
  const { etag, rowCount } = validateBookValues(values);
  const saved = await db.replaceBook({ ...book, values, etag, row_count: rowCount,
    updated_by: actor, updated_at: now }, book.updated_at);
  if (!saved) throw bookConflict();
  try {
    await db.writeAudit({
      ...audit, actorUserId: actor, now,
      detail: { plant: book.plant, period: book.period, ...audit.detail,
        previous_version: book.updated_at, version: now, row_count: rowCount },
    });
  } catch {
    const restored = await db.replaceBook(book, now);
    throw new ApiError(503, 'audit_failed', restored ? 'Không ghi được nhật ký. Đã hoàn tác.'
      : 'Không ghi được nhật ký. Vui lòng liên hệ quản trị viên kiểm tra sổ.');
  }
  return { etag, rowCount };
}

export const bookUploadSchema = z.object({
  values: z.array(z.array(cellSchema).max(30)).min(1).max(20_000),
});

export interface ValidatedBook {
  values: SheetCell[][];
  rowCount: number;
  etag: string;
}

/**
 * Validate a `DataKK` sheet uploaded from admin-web.
 * Header row must have column A containing "chứng từ" and column E containing "tài sản".
 * Returns normalized values, active asset row count, and ETag digest.
 */
export function validateBookValues(rawValues: SheetCell[][]): ValidatedBook {
  const header = rawValues[0];
  if (!header || !titleKey(header[0]).includes('chứng từ') || !titleKey(header[4]).includes('tài sản')) {
    throw new ApiError(
      400,
      'invalid_request',
      'Dòng tiêu đề sheet DataKK không đúng mẫu: cột A phải chứa "Chứng từ" và cột E phải chứa "Tài sản".',
    );
  }

  let rowCount = 0;
  for (let i = 1; i < rawValues.length; i++) {
    const row = rawValues[i];
    if (!row || isArchived(row)) continue;
    const document = cellText(row[0]);
    const assetCode = cellText(row[4]);
    if (!document || !assetCode) continue;

    const qtyCell = row[7];
    if (qtyCell !== undefined && qtyCell !== null && cellText(qtyCell) !== '') {
      const qty = typeof qtyCell === 'number' ? qtyCell : Number(cellText(qtyCell).replace(',', '.'));
      if (!Number.isFinite(qty)) {
        throw new ApiError(400, 'invalid_request', `SL sổ sách ở dòng ${i + 1} (cột H) không phải là số.`);
      }
    }
    rowCount++;
  }

  const serialized = JSON.stringify(rawValues);
  const etag = `"${sha256Hex(`data-book:v1:${serialized}`).slice(0, 16)}"`;
  return { values: rawValues, rowCount, etag };
}


const field = (max: number) => z.string().trim().min(1).max(max).regex(/^(?![=+@-])[^\x00-\x1f\x7f]+$/);
const identity = {
  version: z.number().int().positive(),
  document: field(60),
  assetCode: field(40),
};

export const assetChange = z.discriminatedUnion('operation', [
  z.object({ ...identity, operation: z.literal('archive') }).strict(),
  z.object({ ...identity, operation: z.literal('repair'), statusCode: field(20) }).strict(),
  z.object({
    ...identity,
    operation: z.enum(['create', 'update']),
    assetName: field(300),
    departmentCode: field(30),
    unit: field(30),
    quantity: z.number().finite().min(0).max(1_000_000_000),
    statusCode: field(20),
    holder: z.string().trim().max(64).optional(),
    usedBy: z.string().trim().max(64).optional(),
  }).strict(),
]);

export const assetTransfer = z.object({
  version: identity.version,
  assets: z.array(z.object({ document: identity.document, assetCode: identity.assetCode }).strict()).min(1).max(200),
  holder: z.string().trim().min(1).max(64).optional(),
  usedBy: z.string().trim().min(1).max(64).optional(),
}).strict().refine(v => v.holder || v.usedBy, 'Chọn người quản lý mới hoặc người sử dụng mới.');
