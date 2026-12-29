import { describe, expect, it } from 'vitest';
import {
  computeDashboard,
  formatQuarterKey,
  inventoryReports,
  isRepairStatus,
  mapSemanticStatus,
  qrPayload,
  qrSvgDataUrl,
  mergeAssets,
  mergeMultiPeriodAssets,
  parseBookSheet,
  parseCountSheet,
  plain,
  quarterKey,
  quarterOfPeriod,
  toYearMonth,
} from './assets';

describe('asset-web data aggregator', () => {
  const bookValues = [
    ['Chứng từ', 'Kỳ', 'Mã BP', 'BP sử dụng', 'Mã TS', 'Tên TS', 'ĐVT', 'SL sổ sách', 'Trạng thái'],
    ['DOC01', '1226', 'BP1', 'Sản xuất', 'TS001', 'Máy cắt CNC', 'Cái', 2, '01 - Đang sử dụng'],
    ['DOC01', '1226', 'BP1', 'Sản xuất', 'TS002', 'Xe nâng điện', 'Chiếc', 1, '02 - Chưa sử dụng'],
    ['DOC02', '1226', 'BP2', 'Kho vận', 'TS003', 'Máy in tem', 'Cái', 1, '03 - Hỏng'],
  ];

  const countValues = [
    ['STT', 'Chứng từ', 'Mã BP', 'BP', 'Mã TS', 'Tên TS', 'ĐVT', 'SL SS', 'SL KK', 'CL', 'Trạng thái', 'Ghi chú', 'Xóa', 'TG TH', 'TG ĐB', 'Máy', 'Mã GD', 'Người KK', 'TG Xóa', 'Máy Xóa', 'Người Xóa'],
    [1, 'DOC01', 'BP1', 'Sản xuất', 'TS001', 'Máy cắt CNC', 'Cái', 2, 2, 0, '01 - Đang sử dụng', 'OK', '', '22/12/2026 09:00:00', '22/12/2026 09:00:00', 'PDA-1', 'TX-1', 'nv01', '', '', ''],
    [2, 'DOC01', 'BP1', 'Sản xuất', 'TS002', 'Xe nâng điện', 'Chiếc', 1, 2, 1, '02 - Chưa sử dụng', 'Thừa 1', '', '22/12/2026 09:05:00', '22/12/2026 09:05:00', 'PDA-1', 'TX-2', 'nv01', '', '', ''],
    [3, 'DOC01', 'BP1', 'Sản xuất', 'TS001', 'Máy cắt CNC', 'Cái', 2, 1, -1, '01 - Đang sử dụng', 'Quét nhầm', 'X', '22/12/2026 09:06:00', '22/12/2026 09:06:00', 'PDA-1', 'TX-3', 'nv01', '22/12/2026 09:07:00', 'PDA-1', 'nv01'],
    [4, 'DOC01', 'BP1', 'Sản xuất', 'TS999', 'Laptop ngoài CT', 'Cái', 0, 1, 1, '01 - Đang sử dụng', '', '', '22/12/2026 09:10:00', '22/12/2026 09:10:00', 'PDA-2', 'TX-4', 'nv02', '', '', ''],
  ];

  it('separates plants, excludes deleted extras and uses only book lines as denominator', () => {
    const counts = parseCountSheet(countValues);
    const assets = mergeAssets(parseBookSheet(bookValues), counts);
    const extra = assets.find(a => a.inventoryState === 'EXTRA')!;
    const { progress, issues } = inventoryReports([...assets, { ...extra, plant: 'P2' }]);
    expect(progress).toMatchObject([
      { total: 3, counted: 2, DIFF: 1, EXTRA: 1, UNCOUNTED: 1, percent: 67 },
      { total: 0, EXTRA: 1, percent: null },
    ]);
    expect(issues).toHaveLength(4);
    expect(mergeAssets([], counts.map(row => ({ ...row, deleted: true })))).toEqual([]);
    expect(inventoryReports([])).toEqual({ progress: [], issues: [] });
  });

  it('prints a multiline mobile scanner label and preserves Vietnamese text', () => {
    const bookRows = parseBookSheet([
      [...bookValues[0]!, 'Ghi chú', 'Ngày đưa vào sử dụng'],
      [...bookValues[1]!, 'Khác', '30/03/2020'],
    ]);
    const { assets } = mergeMultiPeriodAssets([{
      companyCode: '6710', companyName: 'A', plant: '6711', plantName: 'P', period: '1226', bookRows, countRows: [],
    }]);
    const asset = assets[0]!;
    expect(qrPayload(asset)).toBe([
      'Mã CT: 6710', 'Mã TS: TS001', 'Tên TS: Máy cắt CNC', 'Mã BP: BP1',
      'BP Sử dụng: Sản xuất', 'Ngày đưa vào sử dụng: 30/03/2020',
    ].join('\n'));
    expect(qrPayload(parseBookSheet(bookValues)[0]!)).toMatch(/Ngày đưa vào sử dụng: $/);
    expect(qrSvgDataUrl(asset)).toMatch(/^data:image\/svg\+xml/);
  });

  it('keeps scan history without resurrecting an archived asset from the same or earlier period', () => {
    const base = { companyCode: 'A', companyName: 'A', plant: '6711', plantName: 'P',
      bookRows: parseBookSheet(bookValues), countRows: parseCountSheet(countValues) };
    const merged = mergeMultiPeriodAssets([
      { ...base, period: '1126' },
      { ...base, period: '1226', bookRows: [], archived: [['DOC01', 'TS001']] },
    ]);
    expect(merged.assets.some(a => a.assetCode === 'TS001')).toBe(false);
    expect(merged.countRows).toHaveLength(8);
  });

  it('reads the holder and lets a later repair status win over an older scan only', () => {
    const at = (statusAt: string) => mergeAssets(parseBookSheet([
      [...bookValues[0]!, 'Ghi chú', 'Mã người quản lý', 'Ngày cập nhật trạng thái', 'Người sử dụng'],
      ['DOC01', '1226', 'BP1', 'Sản xuất', 'TS001', 'Máy', 'Cái', 2, '06 - Đang sửa chữa', '', 'NV001 - Quân', statusAt, 'NV002 - Chi'],
    ]), parseCountSheet(countValues)).find(a => a.assetCode === 'TS001')!;
    expect(at('02/01/2027 08:00:00')).toMatchObject({ holder: 'NV001 - Quân', usedBy: 'NV002 - Chi', latestStatus: '06 - Đang sửa chữa', semanticStatus: 'MAINTENANCE' });
    expect(at('30/11/2026 08:00:00')).toMatchObject({ latestStatus: '01 - Đang sử dụng', semanticStatus: 'IN_USE' });
  });

  it('does not read "chuyển" as "hủy"', () => {
    expect(['Hủy phế', 'Huỷ phế', 'Đang sửa chữa', 'Đang sử dụng', 'Điều chuyển', 'Chưa sử dụng'].map(isRepairStatus))
      .toEqual([true, true, true, true, false, false]);
    expect(mapSemanticStatus('09 - Điều chuyển')).not.toBe('DISPOSED');
  });

  it('normalizes Vietnamese text for diacritic-insensitive search', () => {
    expect(plain('Máy cắt ĐA năng')).toBe('may cat da nang');
  });

  it('merges book and count sheets, excluding deleted rows from totals while preserving history', () => {
    const books = parseBookSheet(bookValues);
    const counts = parseCountSheet(countValues);
    const merged = mergeAssets(books, counts);
    expect(merged).toHaveLength(4);

    const ts1 = merged.find((a) => a.assetCode === 'TS001')!;
    expect(ts1.inventoryState).toBe('MATCHED');
    expect(ts1.countedQuantity).toBe(2);
    expect(ts1.scanCount).toBe(1);
    expect(ts1.records).toHaveLength(2);

    const ts2 = merged.find((a) => a.assetCode === 'TS002')!;
    expect(ts2.inventoryState).toBe('DIFF');
    expect(ts2.difference).toBe(1);

    const ts3 = merged.find((a) => a.assetCode === 'TS003')!;
    expect(ts3.inventoryState).toBe('UNCOUNTED');
    expect(ts3.semanticStatus).toBe('MAINTENANCE');

    const extra = merged.find((a) => a.assetCode === 'TS999')!;
    expect(extra.inventoryState).toBe('EXTRA');
    expect(extra.outOfDocument).toBe(true);

    const stats = computeDashboard(merged, counts);
    expect(stats.totalBookAssets).toBe(3);
    expect(stats.countedAssets).toBe(2);
    expect(stats.matchedAssets).toBe(1);
    expect(stats.diffAssets).toBe(1);
    expect(stats.uncountedAssets).toBe(1);
    expect(stats.extraAssets).toBe(1);
    expect(stats.progressPercent).toBe(67);
  });

  it('sorts periods chronologically and aggregates quarters without double-counting book quantities', () => {
    expect(toYearMonth('1225')).toBeLessThan(toYearMonth('0126'));
    expect(quarterOfPeriod('1126')).toBe(4);
    expect(quarterOfPeriod('1226')).toBe(4);
    expect(quarterKey('1226')).toBe('2026-Q4');
    expect(formatQuarterKey('2026-Q4')).toBe('Quý 4/2026');

    const bookNov = parseBookSheet([
      ['Chứng từ', 'Kỳ', 'Mã BP', 'BP sử dụng', 'Mã TS', 'Tên TS', 'ĐVT', 'SL sổ sách', 'Trạng thái'],
      ['DOC01', '1126', 'BP1', 'Sản xuất', 'TS001', 'Máy cắt CNC', 'Cái', 2, '01 - Đang sử dụng'],
    ]);
    const countNov = parseCountSheet([
      ['STT', 'Chứng từ', 'Mã BP', 'BP', 'Mã TS', 'Tên TS', 'ĐVT', 'SL SS', 'SL KK', 'CL', 'Trạng thái', 'Ghi chú', 'Xóa', 'TG TH', 'TG ĐB', 'Máy', 'Mã GD', 'Người KK', 'TG Xóa', 'Máy Xóa', 'Người Xóa'],
      [1, 'DOC01', 'BP1', 'Sản xuất', 'TS001', 'Máy cắt CNC', 'Cái', 2, 2, 0, '01 - Đang sử dụng', 'Tháng 11 OK', '', '20/11/2026 09:00:00', '', 'PDA-1', 'TX-11', 'nv01', '', '', ''],
    ]);
    const bookDec = parseBookSheet([
      ['Chứng từ', 'Kỳ', 'Mã BP', 'BP sử dụng', 'Mã TS', 'Tên TS', 'ĐVT', 'SL sổ sách', 'Trạng thái'],
      ['DOC01', '1226', 'BP1', 'Sản xuất', 'TS001', 'Máy cắt CNC', 'Cái', 2, '01 - Đang sử dụng'],
    ]);
    const countDec = parseCountSheet([
      ['STT', 'Chứng từ', 'Mã BP', 'BP', 'Mã TS', 'Tên TS', 'ĐVT', 'SL SS', 'SL KK', 'CL', 'Trạng thái', 'Ghi chú', 'Xóa', 'TG TH', 'TG ĐB', 'Máy', 'Mã GD', 'Người KK', 'TG Xóa', 'Máy Xóa', 'Người Xóa'],
      [1, 'DOC01', 'BP1', 'Sản xuất', 'TS001', 'Máy cắt CNC', 'Cái', 2, 1, -1, '01 - Đang sử dụng', 'Tháng 12 thiếu 1', '', '20/12/2026 09:00:00', '', 'PDA-2', 'TX-12', 'nv02', '', '', ''],
    ]);

    const merged = mergeMultiPeriodAssets([
      { plant: '6711', plantName: 'Nhà máy 1', companyCode: '6710', companyName: 'Casla 1', period: '1226', bookRows: bookDec, countRows: countDec },
      { plant: '6711', plantName: 'Nhà máy 1', companyCode: '6710', companyName: 'Casla 1', period: '1126', bookRows: bookNov, countRows: countNov },
      { plant: '6721', plantName: 'Nhà máy 2', companyCode: '6720', companyName: 'Casla 2', period: '1226', bookRows: bookDec, countRows: countDec },
    ]);

    expect(merged.assets).toHaveLength(2);
    const p6711 = merged.assets.find((a) => a.plant === '6711')!;
    expect(p6711.bookQuantity).toBe(2);
    expect(p6711.countedQuantity).toBe(1);
    expect(p6711.inventoryState).toBe('DIFF');
    expect(p6711.period).toBe('1226');
    expect(p6711.records).toHaveLength(2);
    expect(p6711.records[0]!.period).toBe('1226');
    expect(p6711.records[1]!.period).toBe('1126');
  });
});
