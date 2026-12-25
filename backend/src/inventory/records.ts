import { z } from 'zod';

// One inventory row as the app sends it, and how it becomes a row of the report sheet.
// Column meanings follow the sheet "KK - Mapping ghi file" of the functional spec.

export const RECORDS_PER_BATCH_MAX = 50;

// A cell that starts with one of these would be read by Excel as a formula in a cell that
// is not text-formatted. The report is opened by accounting; nothing a client sends may
// ever turn into a formula there.
const FORMULA_LEAD = /^[=+\-@]/;
// Line breaks, tabs and other control characters, and non-breaking spaces.
const UNPRINTABLE = /[\u0000-\u001f\u007f ]+/g;

const text = (min: number, max: number) =>
  z
    .string()
    .transform((value) => value.replace(UNPRINTABLE, ' ').trim())
    .pipe(
      z
        .string()
        .min(min)
        .max(max)
        .refine((value) => !FORMULA_LEAD.test(value), { message: 'must not start with =, +, - or @' }),
    );

export const recordSchema = z.object({
  // {Device ID}-{yyyyMMddHHmmss}-{6-digit counter}. The pattern leaves no room for a formula.
  transaction_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:#-]{0,63}-[0-9]{14}-[0-9]{6}$/),
  document: text(1, 60),
  department_code: text(1, 30),
  // The two names may be empty: for an asset outside the document they come from the QR
  // label, where only the asset code and the department code are required.
  department_name: text(0, 200),
  asset_code: text(1, 40),
  asset_name: text(0, 300),
  unit: text(0, 30).optional(),
  book_quantity: z.number().min(0).max(1_000_000_000),
  counted_quantity: z.number().int().min(-1_000_000).max(1_000_000),
  status: z.string().regex(/^[0-9]{2} - [^\u0000-\u001f\u007f]{1,60}$/),
  note: text(0, 500).optional(),
  performed_date: z.string().regex(/^(0[1-9]|[12][0-9]|3[01])\/(0[1-9]|1[0-2])\/[0-9]{4}$/),
  performed_time: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$/),
  device: text(1, 100),
});

export type InventoryRecord = z.output<typeof recordSchema>;

export const recordsBodySchema = z.object({
  records: z.array(recordSchema).min(1).max(RECORDS_PER_BATCH_MAX),
});

/** Body of a delete mark: the device that asks for it. Who and when come from the server. */
export const deleteMarkBodySchema = z.object({ device: text(1, 100) });

/** A transaction id as a path parameter: the same pattern a record carries. */
export const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:#-]{0,63}-[0-9]{14}-[0-9]{6}$/;

const TEXT = '@';
/**
 * Number format of columns A to U. Every text column is forced to text in the same
 * request that writes the values: without it Excel turns "02/12/2026" into 12 February,
 * "671101041" into a number and "0912345678" into 912345678 (seen against real OneDrive).
 */
export const ROW_FORMAT: readonly string[] = [
  '0', // A STT
  TEXT, // B Chứng từ kiểm kê
  TEXT, // C Mã BP sử dụng
  TEXT, // D BP sử dụng
  TEXT, // E Mã Tài Sản
  TEXT, // F Tên tài sản
  TEXT, // G ĐVT
  'General', // H SL sổ sách
  '0', // I SL kiểm kê
  'General', // J Chênh lệch
  TEXT, // K Trạng thái TSCD
  TEXT, // L Ghi chú
  TEXT, // M Đánh dấu xóa
  TEXT, // N Thời gian thực hiện
  TEXT, // O Thời gian đồng bộ
  TEXT, // P Máy quét
  TEXT, // Q Mã giao dịch
  TEXT, // R Người kiểm kê
  TEXT, // S Thời gian xóa
  TEXT, // T Máy quét xóa
  TEXT, // U Người xóa
];

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const two = (value: number) => String(value).padStart(2, '0');

/** Date and time in Vietnam (UTC+7, no daylight saving), as the report writes them. */
export function vietnamDateTime(epochMs: number): { day: number; month: number; year: number; date: string; time: string } {
  const local = new Date(epochMs + VIETNAM_OFFSET_MS);
  const day = local.getUTCDate();
  const month = local.getUTCMonth() + 1;
  const year = local.getUTCFullYear();
  return {
    day,
    month,
    year,
    date: `${two(day)}/${two(month)}/${year}`,
    time: `${two(local.getUTCHours())}:${two(local.getUTCMinutes())}:${two(local.getUTCSeconds())}`,
  };
}

/** `dd/MM/yyyy HH:mm:ss` in Vietnam: how the report writes a moment in one cell. */
export function vietnamStamp(epochMs: number): string {
  const { date, time } = vietnamDateTime(epochMs);
  return `${date} ${time}`;
}

/**
 * Look of a row in the report, taken from the sample rows the template came with: thin
 * borders all round, Times New Roman 12, 35.25 points high, aligned to the top and centred.
 * Excel has no request that copies the format of another row, and rows below the samples
 * carry leftovers (bold, larger type), so every part is set.
 */
export const ROW_BORDER_SIDES = ['EdgeTop', 'EdgeBottom', 'EdgeLeft', 'EdgeRight', 'InsideVertical', 'InsideHorizontal'] as const;
export const ROW_BORDER = { style: 'Continuous', weight: 'Thin' } as const;
export const ROW_FONT = { name: 'Times New Roman', size: 12, bold: false, italic: false, color: '#000000' } as const;
export const ROW_LAYOUT = { rowHeight: 35.25, verticalAlignment: 'Top', horizontalAlignment: 'Center', wrapText: false } as const;
/** Columns that are not centred: first column, last column, what differs. */
export const ROW_COLUMN_LAYOUT: readonly (readonly [string, string, Record<string, string | boolean>])[] = [
  ['D', 'D', { horizontalAlignment: 'Left' }],
  ['F', 'F', { horizontalAlignment: 'General', wrapText: true }],
  ['G', 'G', { horizontalAlignment: 'General' }],
  ['H', 'I', { horizontalAlignment: 'Right' }],
  ['M', 'U', { horizontalAlignment: 'General' }],
];
