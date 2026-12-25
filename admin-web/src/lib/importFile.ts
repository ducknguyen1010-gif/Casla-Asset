import Papa from 'papaparse';
import { readSheet } from 'read-excel-file/browser';
import { ALL_COMPANIES, COMPANY_CODE_PATTERN, type Role } from './api';
import { MIN_PASSWORD_LENGTH, passwordLength } from './kdf';

export interface ImportRow {
  /** Line number in the file, counting the header as line 1. */
  line: number;
  identifier: string;
  name: string;
  role: Role;
  /** Undefined when the file has no company code column; an empty cell means every company. */
  companyCode?: string;
  /** Empty when a temporary password should be generated. */
  password: string;
  errors: string[];
}

export interface ParsedImport {
  rows: ImportRow[];
  /** Set when the file as a whole cannot be used. */
  fileError?: string;
}

type Field = 'identifier' | 'name' | 'role' | 'company' | 'password';

const HEADER_ALIASES: Record<string, Field> = {
  identifier: 'identifier',
  'mã định danh': 'identifier',
  'ma dinh danh': 'identifier',
  'mã nhân viên': 'identifier',
  'ma nhan vien': 'identifier',
  'mã': 'identifier',
  username: 'identifier',
  name: 'name',
  'họ tên': 'name',
  'ho ten': 'name',
  'họ và tên': 'name',
  'tên': 'name',
  role: 'role',
  'vai trò': 'role',
  'vai tro': 'role',
  'quyền': 'role',
  'company code': 'company',
  company_code: 'company',
  companycode: 'company',
  company: 'company',
  'mã công ty': 'company',
  'ma cong ty': 'company',
  'công ty': 'company',
  'cong ty': 'company',
  password: 'password',
  'mật khẩu': 'password',
  'mat khau': 'password',
};

const ROLE_VALUES: Record<string, Role> = {
  '': 'user',
  user: 'user',
  'người dùng': 'user',
  'nguoi dung': 'user',
  admin: 'admin',
  'quản trị': 'admin',
  'quan tri': 'admin',
};

const IDENTIFIER_PATTERN = /^[A-Za-z0-9._@+-]{3,64}$/;
export const MAX_IMPORT_ROWS = 5000;

const clean = (value: unknown) => String(value ?? '').normalize('NFC').trim();

async function readTable(file: File): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name)) {
    const sheet = await readSheet(file);
    return sheet.map((row) => row.map(clean));
  }
  const text = (await file.text()).replace(/^﻿/, '');
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  return parsed.data.map((row) => row.map(clean));
}

export async function parseImportFile(file: File): Promise<ParsedImport> {
  if (!/\.(csv|xlsx)$/i.test(file.name)) {
    return { rows: [], fileError: 'Chỉ nhận file .csv hoặc .xlsx.' };
  }
  let table: string[][];
  try {
    table = await readTable(file);
  } catch {
    return { rows: [], fileError: 'Không đọc được file. Hãy kiểm tra file có đúng định dạng và không bị hỏng.' };
  }

  const header = table[0];
  if (!header) return { rows: [], fileError: 'File trống.' };

  const columns = new Map<Field, number>();
  header.forEach((title, index) => {
    const field = HEADER_ALIASES[title.toLowerCase()];
    if (field && !columns.has(field)) columns.set(field, index);
  });
  const missing = (['identifier', 'name'] as const).filter((field) => !columns.has(field));
  if (missing.length > 0) {
    return {
      rows: [],
      fileError: `Dòng đầu tiên phải là tiêu đề cột và có đủ cột: identifier, name. Đang thiếu: ${missing.join(', ')}.`,
    };
  }

  const body = table.slice(1).filter((row) => row.some((cell) => cell !== ''));
  if (body.length === 0) return { rows: [], fileError: 'File không có dòng dữ liệu nào.' };
  if (body.length > MAX_IMPORT_ROWS) {
    return { rows: [], fileError: `File có ${body.length} dòng, vượt giới hạn ${MAX_IMPORT_ROWS} dòng mỗi lần import.` };
  }

  const cell = (row: string[], field: Field) => {
    const index = columns.get(field);
    return index === undefined ? '' : (row[index] ?? '');
  };

  const firstLineOf = new Map<string, number>();
  const rows = body.map((raw, index): ImportRow => {
    const line = index + 2;
    const identifier = cell(raw, 'identifier');
    const name = cell(raw, 'name');
    const roleText = cell(raw, 'role').toLowerCase();
    const password = cell(raw, 'password');
    const companyCode = columns.has('company') ? cell(raw, 'company').toUpperCase() || ALL_COMPANIES : undefined;
    const errors: string[] = [];

    if (!IDENTIFIER_PATTERN.test(identifier)) {
      errors.push('Mã định danh phải dài 3-64 ký tự, chỉ gồm chữ không dấu, số và . _ @ + -');
    } else {
      const key = identifier.toLowerCase();
      const earlier = firstLineOf.get(key);
      if (earlier !== undefined) errors.push(`Trùng mã định danh với dòng ${earlier}`);
      else firstLineOf.set(key, line);
    }
    if (name.length === 0) errors.push('Thiếu họ tên');
    else if (name.length > 100) errors.push('Họ tên dài quá 100 ký tự');

    const role = ROLE_VALUES[roleText];
    if (role === undefined) errors.push('Vai trò phải là "user" hoặc "admin" (để trống là user)');
    if (companyCode !== undefined && !COMPANY_CODE_PATTERN.test(companyCode)) {
      errors.push('Company code phải là một mã công ty (chữ và số, ví dụ 6710) hoặc * cho mọi công ty');
    }
    if (password !== '' && passwordLength(password) < MIN_PASSWORD_LENGTH) {
      errors.push(`Mật khẩu phải dài ít nhất ${MIN_PASSWORD_LENGTH} ký tự (hoặc để trống để tự sinh)`);
    }

    return { line, identifier, name, role: role ?? 'user', companyCode, password, errors };
  });

  return { rows };
}

/** Quote a value for CSV. Free text that a spreadsheet would run as a formula is defused. */
function csvCell(value: string, freeText: boolean): string {
  const safe = freeText && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(header: string[], rows: string[][], freeTextColumns: number[] = []): string {
  const lines = [header, ...rows].map((row) =>
    row.map((value, column) => csvCell(value, freeTextColumns.includes(column))).join(','),
  );
  // The BOM makes Excel read the file as UTF-8, so Vietnamese names display correctly.
  return `﻿${lines.join('\r\n')}\r\n`;
}

export function downloadTextFile(filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
