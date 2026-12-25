import { type InventoryRecord, vietnamStamp } from './records';

export type Cell = string | number;

export interface LedgerRow {
  transaction_id: string;
  seq: number;
  cells: Cell[];
  deleted: boolean;
  received_at: number;
}

/** Titles of columns A to U (layout v2). */
export const REPORT_TITLES: readonly string[] = [
  'STT',
  'Chứng từ kiểm kê',
  'Mã BP sử dụng',
  'BP sử dụng',
  'Mã Tài Sản',
  'Tên tài sản',
  'ĐVT',
  'SL sổ sách',
  'SL kiểm kê',
  'Chênh lệch',
  'Trạng thái TSCD',
  'Ghi chú',
  'Đánh dấu xóa',
  'Thời gian thực hiện',
  'Thời gian đồng bộ',
  'Máy quét',
  'Mã giao dịch',
  'Người kiểm kê',
  'Thời gian xóa',
  'Máy quét xóa',
  'Người xóa',
];

export const COLUMN = {
  stt: 0,
  asset: 4,
  book: 7,
  counted: 8,
  difference: 9,
  deleted: 12,
  received: 13,
  synced: 14,
  device: 15,
  transaction: 16,
  taker: 17,
  deletedAt: 18,
  deletedDevice: 19,
  deletedBy: 20,
} as const;

export const DELETE_MARK = 'X';
export const isMarked = (cells: Cell[]) => String(cells[COLUMN.deleted] ?? '').trim().toUpperCase() === DELETE_MARK;

export const LEGACY_TITLES: readonly string[] = [
  ...REPORT_TITLES.slice(0, 12),
  'Ngày thực hiện',
  'Thời gian thực hiện',
  'Ngày đồng bộ',
  'Thời gian đồng bộ',
  'Máy quét',
  'Mã giao dịch',
  'Người kiểm kê',
];

function splitStamp(value: Cell | undefined): [string, string] {
  const text = String(value ?? '').trim();
  const space = text.indexOf(' ');
  return space < 0 ? [text, ''] : [text.slice(0, space), text.slice(space + 1).trim()];
}

export function toLegacyCells(cells: Cell[]): Cell[] {
  const at = (index: number): Cell => cells[index] ?? '';
  return [
    ...Array.from({ length: 12 }, (_unused, index) => at(index)),
    ...splitStamp(cells[COLUMN.received]),
    ...splitStamp(cells[COLUMN.synced]),
    at(COLUMN.device),
    at(COLUMN.transaction),
    at(COLUMN.taker),
  ];
}

export function buildRowCells(record: InventoryRecord, taker: string, receivedAtMs: number, seq: number): Cell[] {
  const stamp = vietnamStamp(receivedAtMs);
  return [
    seq,
    record.document,
    record.department_code,
    record.department_name,
    record.asset_code,
    record.asset_name,
    record.unit ?? '',
    record.book_quantity,
    record.counted_quantity,
    record.counted_quantity - record.book_quantity,
    record.status,
    record.note ?? '',
    '',
    stamp,
    stamp,
    record.device,
    record.transaction_id,
    taker,
    '',
    '',
    '',
  ];
}

export function markedCells(cells: Cell[], device: string, user: string, atMs: number): Cell[] {
  const out = [...cells];
  out[COLUMN.deleted] = DELETE_MARK;
  out[COLUMN.deletedAt] = vietnamStamp(atMs);
  out[COLUMN.deletedDevice] = device;
  out[COLUMN.deletedBy] = user;
  return out;
}

export interface ReportSummary {
  plant: string;
  period: string;
  rows: number;
  active_rows: number;
  deleted_rows: number;
  last_received_at: number | null;
}

export function formatReportPayload(rows: LedgerRow[], layout: 'v2' | 'legacy') {
  const sorted = [...rows].sort((a, b) => a.seq - b.seq);
  if (layout === 'v2') {
    return { values: [REPORT_TITLES, ...sorted.map((row) => row.cells)] };
  }
  return {
    values: [
      LEGACY_TITLES,
      ...sorted.filter((row) => !row.deleted && !isMarked(row.cells)).map((row) => toLegacyCells(row.cells)),
    ],
  };
}
