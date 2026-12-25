import { isArchived, type SheetCell } from './books';
import ExcelJS from 'exceljs';
import { cellText, SHEET_REPORT } from './files';
import { COLUMN, type LedgerRow, REPORT_TITLES, isMarked } from './ledger';
import { vietnamStamp } from './records';

const COLUMN_WIDTHS: readonly number[] = [
  6,  // A STT
  18, // B Chứng từ kiểm kê
  16, // C Mã BP sử dụng
  28, // D BP sử dụng
  18, // E Mã Tài Sản
  36, // F Tên tài sản
  10, // G ĐVT
  13, // H SL sổ sách
  13, // I SL kiểm kê
  13, // J Chênh lệch
  24, // K Trạng thái TSCD
  28, // L Ghi chú
  14, // M Đánh dấu xóa
  21, // N Thời gian thực hiện
  21, // O Thời gian đồng bộ
  20, // P Máy quét
  32, // Q Mã giao dịch
  16, // R Người kiểm kê
  21, // S Thời gian xóa
  20, // T Máy quét xóa
  16, // U Người xóa
];

const TEXT_COLUMNS = new Set([2, 3, 4, 5, 6, 7, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin' },
  left: { style: 'thin' },
  bottom: { style: 'thin' },
  right: { style: 'thin' },
};

const formatPeriodLabel = (period: string) =>
  period.length === 4 ? `${period.slice(0, 2)}/20${period.slice(2)}` : period;

function periodSortKey(period: string): number {
  if (period.length !== 4) return 0;
  const mm = Number(period.slice(0, 2));
  const yy = Number(period.slice(2));
  if (!Number.isFinite(mm) || !Number.isFinite(yy)) return 0;
  return (2000 + yy) * 100 + mm;
}

function toNum(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const parsed = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Generate the 21-column `BBKK-{plant}-{period}.xlsx` workbook from Supabase rows.
 */
export async function buildReportWorkbook(
  rows: LedgerRow[],
  options: { includeDeleted?: boolean } = {},
): Promise<Buffer> {
  const includeDeleted = options.includeDeleted ?? true;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Casla-Asset Local';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(SHEET_REPORT);

  COLUMN_WIDTHS.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });

  const headerRow = sheet.addRow([...REPORT_TITLES]);
  headerRow.height = 28;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Times New Roman', size: 12, bold: true, color: { argb: 'FF000000' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
    cell.border = THIN_BORDER;
  });

  const sorted = [...rows]
    .sort((a, b) => a.seq - b.seq)
    .filter((row) => includeDeleted || (!row.deleted && !isMarked(row.cells)));

  sorted.forEach((entry, index) => {
    const cells = Array.from({ length: REPORT_TITLES.length }, (_, col) => entry.cells[col] ?? '');
    cells[COLUMN.stt] = index + 1;
    const excelRow = sheet.addRow(cells);
    excelRow.height = 22;

    excelRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cell.font = { name: 'Times New Roman', size: 12, color: { argb: 'FF000000' } };
      cell.border = THIN_BORDER;
      if (colNumber === 1) {
        cell.numFmt = '0';
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else if (colNumber === 8 || colNumber === 9 || colNumber === 10) {
        cell.numFmt = colNumber === 9 ? '0' : 'General';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (colNumber === 4 || colNumber === 6 || colNumber === 12) {
        cell.numFmt = '@';
        cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      } else {
        if (TEXT_COLUMNS.has(colNumber)) cell.numFmt = '@';
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
    });
  });

  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: REPORT_TITLES.length },
  };

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export interface ScopedReportSection {
  plant: string;
  plantName: string;
  period: string;
  book: SheetCell[][];
  rows: LedgerRow[];
}

/**
 * Generate a 2-sheet scoped Excel report (`Tổng hợp` + `Chi tiết BBKK`) for
 * period, quarter, or year exports from the user-facing asset portal.
 */
export async function buildScopedReportWorkbook(input: {
  title: string;
  scopeLabel: string;
  sections: ScopedReportSection[];
  includeDeleted?: boolean;
}): Promise<Buffer> {
  const includeDeleted = input.includeDeleted ?? true;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Casla-Asset Local';
  workbook.created = new Date();

  // Sheet 1: Tổng hợp
  const summarySheet = workbook.addWorksheet('Tổng hợp');
  const summaryWidths = [6, 12, 28, 14, 12, 12, 14, 16, 16, 20, 18];
  summaryWidths.forEach((w, i) => {
    summarySheet.getColumn(i + 1).width = w;
  });

  const titleRow = summarySheet.addRow([input.title]);
  summarySheet.mergeCells(1, 1, 1, summaryWidths.length);
  titleRow.height = 28;
  titleRow.getCell(1).font = { name: 'Times New Roman', size: 14, bold: true, color: { argb: 'FF123594' } };
  titleRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

  const metaRow = summarySheet.addRow([`Phạm vi: ${input.scopeLabel} · Xuất lúc: ${vietnamStamp(Date.now())}`]);
  summarySheet.mergeCells(2, 1, 2, summaryWidths.length);
  metaRow.getCell(1).font = { name: 'Times New Roman', size: 11, italic: true, color: { argb: 'FF555555' } };

  summarySheet.addRow([]);

  const sHeader = summarySheet.addRow([
    'STT',
    'Mã Plant',
    'Tên nhà máy',
    'Kỳ kiểm kê',
    'Tổng dòng',
    'Hiệu lực',
    'Đánh dấu xoá',
    'Tổng SL sổ sách',
    'Tổng SL kiểm kê',
    'Lệch đã kiểm (trong sổ)',
    'SL sổ chưa kiểm',
  ]);
  sHeader.height = 26;
  sHeader.eachCell((cell) => {
    cell.font = { name: 'Times New Roman', size: 11, bold: true, color: { argb: 'FF000000' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE4E9F3' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });

  let totalRows = 0;
  let totalActive = 0;
  let totalDeleted = 0;
  let totalBook = 0;
  let totalCounted = 0;
  let totalDifference = 0;
  let totalPending = 0;

  const sortedSections = [...input.sections].sort(
    (a, b) => periodSortKey(b.period) - periodSortKey(a.period) || a.plant.localeCompare(b.plant),
  );

  sortedSections.forEach((sec, idx) => {
    const active = sec.rows.filter((r) => !r.deleted && !isMarked(r.cells));
    const deletedCount = sec.rows.length - active.length;
    const key = (doc: unknown, code: unknown) => JSON.stringify([doc, code].map(v => cellText(v).replace(/\s+/g, ' ')));
    const archived = new Set(sec.book.filter(isArchived).map(row => key(row[0], row[4])));
    const counts = new Map<string, number>();
    let countedQty = 0;
    for (const { cells } of active) {
      const id = key(cells[1], cells[COLUMN.asset]);
      if (archived.has(id)) continue;
      const qty = toNum(cells[COLUMN.counted]);
      countedQty += qty;
      counts.set(id, (counts.get(id) ?? 0) + qty);
    }
    const quantities = new Map<string, number>();
    let bookQty = 0;
    let pending = 0;
    let difference = 0;
    for (const row of sec.book) {
      if (!cellText(row[0]) || !cellText(row[4]) || isArchived(row)) continue;
      const qty = toNum(row[7]);
      bookQty += qty;
      const id = key(row[0], row[4]);
      quantities.set(id, (quantities.get(id) ?? 0) + qty);
    }
    for (const [id, qty] of quantities) {
      const actual = counts.get(id);
      if (actual === undefined) pending += qty;
      else difference += actual - qty;
    }
    totalDifference += difference;
    totalPending += pending;

    totalRows += sec.rows.length;
    totalActive += active.length;
    totalDeleted += deletedCount;
    totalBook += bookQty;
    totalCounted += countedQty;

    const r = summarySheet.addRow([
      idx + 1,
      sec.plant,
      sec.plantName,
      formatPeriodLabel(sec.period),
      sec.rows.length,
      active.length,
      deletedCount,
      bookQty,
      countedQty,
      difference,
      pending,
    ]);
    r.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = { name: 'Times New Roman', size: 11 };
      cell.border = THIN_BORDER;
      if (col === 3) {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      } else if (col >= 5) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = col >= 8 ? 'General' : '0';
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
    });
  });

  const totRow = summarySheet.addRow([
    '',
    '',
    'Tổng cộng',
    '',
    totalRows,
    totalActive,
    totalDeleted,
    totalBook,
    totalCounted,
    totalDifference,
    totalPending,
  ]);
  totRow.eachCell({ includeEmpty: true }, (cell, col) => {
    cell.font = { name: 'Times New Roman', size: 11, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F5F4' } };
    cell.border = THIN_BORDER;
    if (col === 3) cell.alignment = { vertical: 'middle', horizontal: 'left' };
    else if (col >= 5) {
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
      cell.numFmt = col >= 8 ? 'General' : '0';
    } else cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });

  summarySheet.views = [{ state: 'frozen', ySplit: 4 }];

  // Sheet 2: Chi tiết BBKK (Plant + Kỳ + 21 columns)
  const detailSheet = workbook.addWorksheet('Chi tiết BBKK');
  [10, 12, ...COLUMN_WIDTHS].forEach((w, i) => {
    detailSheet.getColumn(i + 1).width = w;
  });

  const detailHeader = detailSheet.addRow(['Plant', 'Kỳ', ...REPORT_TITLES]);
  detailHeader.height = 28;
  detailHeader.eachCell((cell) => {
    cell.font = { name: 'Times New Roman', size: 11, bold: true, color: { argb: 'FF000000' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
    cell.border = THIN_BORDER;
  });

  let detailIndex = 1;
  for (const sec of sortedSections) {
    const filtered = [...sec.rows]
      .sort((a, b) => a.seq - b.seq)
      .filter((r) => includeDeleted || (!r.deleted && !isMarked(r.cells)));
    for (const entry of filtered) {
      const cells = Array.from({ length: REPORT_TITLES.length }, (_, col) => entry.cells[col] ?? '');
      cells[COLUMN.stt] = detailIndex++;
      const row = detailSheet.addRow([sec.plant, formatPeriodLabel(sec.period), ...cells]);
      row.height = 20;
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        cell.font = { name: 'Times New Roman', size: 11 };
        cell.border = THIN_BORDER;
        const innerCol = colNumber - 2; // relative to REPORT_TITLES (1..21)
        if (colNumber <= 2 || innerCol === 1) {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          if (colNumber <= 2) cell.numFmt = '@';
          else cell.numFmt = '0';
        } else if (innerCol === 8 || innerCol === 9 || innerCol === 10) {
          cell.numFmt = innerCol === 9 ? '0' : 'General';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else if (innerCol === 4 || innerCol === 6 || innerCol === 12) {
          cell.numFmt = '@';
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        } else {
          if (TEXT_COLUMNS.has(innerCol)) cell.numFmt = '@';
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        }
      });
    }
  }

  detailSheet.views = [{ state: 'frozen', ySplit: 1 }];
  detailSheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: REPORT_TITLES.length + 2 },
  };

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
