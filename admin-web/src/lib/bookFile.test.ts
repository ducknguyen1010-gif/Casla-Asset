import { describe, expect, it } from 'vitest';
import { parseBookRows } from './bookFile';

describe('parseBookRows', () => {
  it('parses valid DataKK sheet rows', () => {
    const parsed = parseBookRows([
      ['Chứng từ kiểm kê', 'Kỳ', 'Mã BP', 'BP', 'Mã Tài Sản', 'Tên TS', 'ĐVT', 'SL sổ sách', 'Trạng thái'],
      ['DOC01', '1226', 'BP1', 'Sản xuất', 'TS01', 'Máy', 'Cái', 2, '01 - Đang sử dụng'],
      ['', '', '', '', '', '', '', '', ''],
    ]);
    expect(parsed.fileError).toBeUndefined();
    expect(parsed.errors).toEqual([]);
    expect(parsed.rowCount).toBe(1);
  });

  it('keeps label data through column 30 and excludes internal flags', () => {
    const header = ['Chứng từ', '', '', '', 'Tài sản'];
    header[29] = 'Ngày đưa vào sử dụng';
    const row = ['DOC01', '', '', '', 'TS01'];
    row[29] = '30/03/2020';
    row[30] = 'DELETED';
    const { values } = parseBookRows([header, row]);
    expect(values[1]!.slice(29)).toEqual(['30/03/2020']);
  });

  it('rejects wrong header layout', () => {
    const parsed = parseBookRows([['Col A', 'Col B', 'Col C', 'Col D', 'Col E']]);
    expect(parsed.fileError).toContain('DataKK');
  });

  it('reports non-numeric book quantity', () => {
    const parsed = parseBookRows([
      ['Chứng từ', '', '', '', 'Tài sản', '', '', 'SL sổ sách'],
      ['DOC01', '', '', '', 'TS01', '', '', 'hai'],
    ]);
    expect(parsed.errors).toHaveLength(1);
  });
});
