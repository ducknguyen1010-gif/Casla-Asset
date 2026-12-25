export const PLANT_PATTERN = /^[0-9A-Z]{4}$/;
/** Month and two-digit year, e.g. 1226 for December 2026. */
export const PERIOD_PATTERN = /^(0[1-9]|1[0-2])[0-9]{2}$/;
export const COMPANY_PATTERN = /^[0-9A-Z]{1,10}$/;

export const MASTER_FILE = 'Master Data.xlsx';
export const SHEET_DATA = 'DataKK';
export const SHEET_REPORT = 'Mẫu BBKK';

export function periodFileNames(plant: string, period: string) {
  const key = `${plant}-${period}`;
  return {
    data: `Data-${key}.xlsx`,
    report: `BBKK-${key}.xlsx`,
  };
}

/**
 * A cell as text: codes arrive as numbers or strings depending on how the cell was typed,
 * and text typed in Excel often carries non-breaking spaces.
 */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\u00a0/g, ' ').trim();
}

export function titleKey(value: unknown): string {
  return cellText(value).normalize('NFC').toLowerCase();
}
