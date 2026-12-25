import { SheetNotFoundError, readSheet } from 'read-excel-file/browser';

export type SheetCell = string | number;

export interface ParsedBook {
  values: SheetCell[][];
  rowCount: number;
  errors: string[];
  fileError?: string;
}

const cleanText = (value: unknown): string =>
  String(value ?? '')
    .normalize('NFC')
    .replace(/\u00a0/g, ' ')
    .trim();

const normalizeCell = (value: unknown): SheetCell => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    const d = String(value.getDate()).padStart(2, '0');
    const m = String(value.getMonth() + 1).padStart(2, '0');
    return `${d}/${m}/${value.getFullYear()}`;
  }
  return cleanText(value);
};

export function parseBookRows(rawRows: unknown[][]): ParsedBook {
  if (rawRows.length === 0) {
    return { values: [], rowCount: 0, errors: [], fileError: 'File Excel không có dữ liệu.' };
  }

  const values: SheetCell[][] = rawRows.map((row) => row.slice(0, 30).map(normalizeCell));
  const header = values[0] ?? [];
  const colA = cleanText(header[0]).toLowerCase();
  const colE = cleanText(header[4]).toLowerCase();
  if (!colA.includes('chứng từ') || !colE.includes('tài sản')) {
    return {
      values: [],
      rowCount: 0,
      errors: [],
      fileError: 'Dòng tiêu đề không đúng mẫu DataKK: cột A phải chứa "Chứng từ" và cột E phải chứa "Tài sản".',
    };
  }

  const errors: string[] = [];
  let rowCount = 0;
  for (let i = 1; i < values.length; i++) {
    const row = values[i] ?? [];
    const document = cleanText(row[0]);
    const assetCode = cleanText(row[4]);
    if (!document || !assetCode) continue;

    const qtyCell = row[7];
    if (qtyCell !== undefined && cleanText(qtyCell) !== '') {
      const qty = typeof qtyCell === 'number' ? qtyCell : Number(cleanText(qtyCell).replace(',', '.'));
      if (!Number.isFinite(qty)) {
        errors.push(`Dòng ${i + 1}: SL sổ sách "${cleanText(qtyCell)}" (cột H) không phải là số.`);
      }
    }
    rowCount++;
  }

  return { values, rowCount, errors };
}

export async function parseBookFile(file: File): Promise<ParsedBook> {
  if (!/\.xlsx$/i.test(file.name)) {
    return { values: [], rowCount: 0, errors: [], fileError: 'Chỉ nhận file .xlsx.' };
  }
  try {
    let rows: unknown[][];
    try {
      rows = (await readSheet(file, 'DataKK')) as unknown[][];
    } catch (error) {
      if (error instanceof SheetNotFoundError) {
        rows = (await readSheet(file)) as unknown[][];
      } else {
        throw error;
      }
    }
    return parseBookRows(rows);
  } catch {
    return {
      values: [],
      rowCount: 0,
      errors: [],
      fileError: 'Không đọc được file Excel. Hãy kiểm tra file đúng định dạng .xlsx và không bị hỏng.',
    };
  }
}
