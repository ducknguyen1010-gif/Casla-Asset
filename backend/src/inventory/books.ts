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
  z.object({
    ...identity,
    operation: z.enum(['create', 'update']),
    assetName: field(300),
    departmentCode: field(30),
    unit: field(30),
    quantity: z.number().finite().min(0).max(1_000_000_000),
    statusCode: field(20),
  }).strict(),
]);
