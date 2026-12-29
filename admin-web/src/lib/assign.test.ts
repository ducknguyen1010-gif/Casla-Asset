import { expect, it } from 'vitest';
import { assignRows, byNewest, reaches } from './assign';

it('đọc người quản lý, người sử dụng theo tiêu đề cột', () => {
  const head = ['CT', 'Kỳ', 'Mã BP', 'BP', 'Mã TS', 'Tên', 'ĐVT', 'SL', 'TT', 'Người sử dụng', 'Mã người quản lý'];
  expect(assignRows([head, ['D1', '', '', 'Kho', 'A1', 'Máy', '', 1, '', 'NV2 - B', 'NV1 - A'], ['', '', '', '', '', '', '', '', '']]))
    .toEqual([{ key: '0', document: 'D1', assetCode: 'A1', name: 'Máy', department: 'Kho', holder: 'NV1 - A', usedBy: 'NV2 - B' }]);
  expect(assignRows([head.slice(0, 9), ['D1', '', '', '', 'A1']])[0]).toMatchObject({ holder: '', usedBy: '' });
  expect(assignRows([])).toEqual([]);
});

it('xếp kỳ mới trước và chỉ đưa ra nhà máy người nhận xem được', () => {
  expect([{ plant: '1', period: '1226' }, { plant: '1', period: '0127' }].sort(byNewest)[0]!.period).toBe('0127');
  const plant = { company_code: '6710', plant: '6711' };
  expect(reaches({ company_code: '6710' }, plant)).toBe(true);
  expect(reaches({ company_code: '6720' }, plant)).toBe(false);
  expect(reaches({ company_code: '*', access: { plants: ['6710:6712'] } }, plant)).toBe(false);
});
