import { describe, expect, it } from 'vitest';
import { diffDepartments, diffPlants, parseMasterTables } from './masterFile';

const PLANT_HEADER = ['Company Code', 'Tên công ty', 'Mã Plant', 'Tên plant'];
const STATUS_HEADER = ['Mã TT', 'Tên TT', 'SLKK'];
const STATUSES = [STATUS_HEADER, ['01', 'Đang sử dụng'], ['02', 'Không sử dụng']];
const DEPARTMENT_HEADER = ['Plant', 'Mã BP', 'BP sử dụng'];
const NO_DEPARTMENTS = [DEPARTMENT_HEADER];
const ONE_PLANT = [PLANT_HEADER, [6710, 'Casla', 6711, 'NM 1']];
const plant = (code: string, company = '6710', name = `Nhà máy ${code}`) => ({
  company_code: company,
  company_name: 'Công ty Cổ phần Casla',
  plant: code,
  plant_name: name,
});

describe('parseMasterTables', () => {
  it('reads codes typed as numbers, cleans spaces and skips blank rows', () => {
    const parsed = parseMasterTables(
      [
        PLANT_HEADER,
        [6710, 'Công ty Cổ phần Casla', 6711, 'Nhà máy túi CASLA 1 '],
        [null, null, null, null],
        [6710, ' Công ty Cổ phần Casla', '671V', 'Văn phòng CASLA', 'ghi chú ở cột E'],
      ],
      [STATUS_HEADER, ['01', 'Đang sử dụng '], ['', ''], [7, 'Không có trong chứng từ KK']],
      NO_DEPARTMENTS,
    );
    expect(parsed.fileError).toBeUndefined();
    expect(parsed.errors).toEqual([]);
    expect(parsed.plants).toEqual([
      { company_code: '6710', company_name: 'Công ty Cổ phần Casla', plant: '6711', plant_name: 'Nhà máy túi CASLA 1' },
      { company_code: '6710', company_name: 'Công ty Cổ phần Casla', plant: '671V', plant_name: 'Văn phòng CASLA' },
    ]);
    expect(parsed.statuses).toEqual([
      { code: '01', name: 'Đang sử dụng', default_quantity: null },
      { code: '7', name: 'Không có trong chứng từ KK', default_quantity: null },
    ]);
    expect(parsed.departments).toEqual([]);
  });

  it('reads SLKK as an integer or nothing', () => {
    const parsed = parseMasterTables(
      ONE_PLANT,
      [STATUS_HEADER, ['01', 'Đang sử dụng', null], ['03', 'Mất', 0], ['04', 'Thừa', ' 2 '], ['05', 'Âm', -1], ['06', 'Trống', ' '], ['07', 'Ngắn']],
      NO_DEPARTMENTS,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.statuses.map((entry) => entry.default_quantity)).toEqual([null, 0, 2, -1, null, null]);
  });

  it('reads a status sheet that has no SLKK column', () => {
    const parsed = parseMasterTables(ONE_PLANT, [['Mã TT', 'Tên TT'], ['01', 'Đang sử dụng']], NO_DEPARTMENTS);
    expect(parsed.errors).toEqual([]);
    expect(parsed.statuses).toEqual([{ code: '01', name: 'Đang sử dụng', default_quantity: null }]);
  });

  it('reports an SLKK that is not an integer within the limits', () => {
    const parsed = parseMasterTables(
      ONE_PLANT,
      [STATUS_HEADER, ['01', 'Một', 1.5], ['02', 'Hai', 'không'], ['03', 'Ba', 1_000_001], ['04', 'Bốn', -1_000_001], ['05', 'Năm', 1_000_000]],
      NO_DEPARTMENTS,
    );
    expect(parsed.errors).toHaveLength(4);
    expect(parsed.errors[0]).toMatch(/^DM Trạng thái, dòng 2: SLKK "1\.5" phải là số nguyên/);
    expect(parsed.errors[1]).toMatch(/^DM Trạng thái, dòng 3: SLKK "không"/);
    expect(parsed.errors[2]).toMatch(/^DM Trạng thái, dòng 4: SLKK "1000001"/);
    expect(parsed.errors[3]).toMatch(/^DM Trạng thái, dòng 5: SLKK "-1000001"/);
    expect(parsed.statuses[4]?.default_quantity).toBe(1_000_000);
  });

  it('reads departments with codes typed as numbers and skips rows without a code', () => {
    const parsed = parseMasterTables(
      [PLANT_HEADER, [6710, 'Casla', 6711, 'NM 1'], [6710, 'Casla', '671V', 'VP']],
      STATUSES,
      [
        DEPARTMENT_HEADER,
        [6711, 671101021, 'Xưởng Kéo sợi quai '],
        [null, null, null],
        [6711, '', 'Ghi chú không có mã'],
        ['671V', 'VP01', ' Phòng Kế toán', 'cột D'],
        // The same code under another plant is another department.
        ['671V', 671101021, 'Kho'],
      ],
    );
    expect(parsed.fileError).toBeUndefined();
    expect(parsed.errors).toEqual([]);
    expect(parsed.departments).toEqual([
      { plant: '6711', code: '671101021', name: 'Xưởng Kéo sợi quai' },
      { plant: '671V', code: 'VP01', name: 'Phòng Kế toán' },
      { plant: '671V', code: '671101021', name: 'Kho' },
    ]);
  });

  it('takes a department sheet with a header and no rows', () => {
    const parsed = parseMasterTables(ONE_PLANT, STATUSES, NO_DEPARTMENTS);
    expect(parsed.fileError).toBeUndefined();
    expect(parsed.departments).toEqual([]);
  });

  it('reports each bad department row with its sheet and line', () => {
    const parsed = parseMasterTables(ONE_PLANT, STATUSES, [
      DEPARTMENT_HEADER,
      [6711, 'A1', 'Xưởng 1'],
      ['671', 'A2', 'Plant ngắn'],
      [6712, 'A3', 'Plant lạ'],
      [6711, 'A1', 'Trùng'],
      [6711, 'x'.repeat(31), 'Mã dài'],
      [6711, 'A4', ''],
      [6711, 'A5', 'y'.repeat(101)],
      [6711, '=A6', '+Tên'],
      [6711, '-7', '@Tên'],
    ]);
    expect(parsed.fileError).toBeUndefined();
    expect(parsed.errors).toEqual([
      'BP sử dụng, dòng 3: mã plant "671" phải gồm đúng 4 ký tự chữ in hoa hoặc số',
      'BP sử dụng, dòng 4: plant 6712 không có trong sheet "DM Plant"',
      'BP sử dụng, dòng 5: trùng mã bộ phận A1 của plant 6711 với dòng 2',
      'BP sử dụng, dòng 6: mã bộ phận dài quá 30 ký tự',
      'BP sử dụng, dòng 7: thiếu tên bộ phận',
      'BP sử dụng, dòng 8: tên bộ phận dài quá 100 ký tự',
      'BP sử dụng, dòng 9: mã bộ phận không được bắt đầu bằng =, +, - hoặc @; tên bộ phận không được bắt đầu bằng =, +, - hoặc @',
      'BP sử dụng, dòng 10: mã bộ phận không được bắt đầu bằng =, +, - hoặc @; tên bộ phận không được bắt đầu bằng =, +, - hoặc @',
    ]);
    expect(parsed.departments).toHaveLength(9);
  });

  it('refuses more departments than the server stores', () => {
    const rows = Array.from({ length: 5001 }, (_, index) => [6711, `BP${index}`, 'Bộ phận']);
    expect(parseMasterTables(ONE_PLANT, STATUSES, [DEPARTMENT_HEADER, ...rows]).fileError).toContain('5001');
  });

  it('names the sheet whose header row is too narrow or missing', () => {
    expect(parseMasterTables([['Company Code', 'Tên công ty']], STATUSES, NO_DEPARTMENTS).fileError).toContain('DM Plant');
    expect(parseMasterTables([], STATUSES, NO_DEPARTMENTS).fileError).toContain('DM Plant');
    expect(parseMasterTables(ONE_PLANT, [['Mã TT']], NO_DEPARTMENTS).fileError).toContain('DM Trạng thái');
    expect(parseMasterTables(ONE_PLANT, STATUSES, [['Plant', 'Mã BP']]).fileError).toContain('BP sử dụng');
    expect(parseMasterTables(ONE_PLANT, STATUSES, []).fileError).toContain('BP sử dụng');
  });

  it('refuses a sheet without data rows', () => {
    expect(parseMasterTables([PLANT_HEADER, ['', '', '', '']], STATUSES, NO_DEPARTMENTS).fileError).toContain('DM Plant');
    expect(parseMasterTables(ONE_PLANT, [STATUS_HEADER], NO_DEPARTMENTS).fileError).toContain('DM Trạng thái');
  });

  it('refuses more rows than the server stores', () => {
    const rows = Array.from({ length: 501 }, (_, index) => [6710, 'Casla', 1000 + index, 'NM']);
    expect(parseMasterTables([PLANT_HEADER, ...rows], STATUSES, NO_DEPARTMENTS).fileError).toContain('501');
  });

  it('reports each bad row with its sheet and line, and keeps the good ones', () => {
    const parsed = parseMasterTables(
      [
        PLANT_HEADER,
        [6710, 'Casla', 6711, 'NM 1'],
        [6710, 'Casla', 67111, 'Mã dài'],
        [6710, 'Casla', 6711, 'Trùng'],
        ['67/10', 'Casla', 6712, 'Company sai'],
        [6710, '', '671v', ''],
        [6710, 'x'.repeat(101), 6713, 'Tên dài'],
      ],
      [STATUS_HEADER, ['01', 'Đang sử dụng'], ['01', 'Trùng'], ['02', ''], ['0'.repeat(11), 'Mã dài']],
      NO_DEPARTMENTS,
    );
    expect(parsed.fileError).toBeUndefined();
    expect(parsed.errors).toHaveLength(8);
    expect(parsed.errors[0]).toMatch(/^DM Plant, dòng 3: mã plant "67111"/);
    expect(parsed.errors[1]).toBe('DM Plant, dòng 4: trùng mã plant 6711 với dòng 2');
    expect(parsed.errors[2]).toMatch(/^DM Plant, dòng 5: company code "67\/10"/);
    expect(parsed.errors[3]).toMatch(/^DM Plant, dòng 6: mã plant "671v".*thiếu tên công ty; thiếu tên plant$/);
    expect(parsed.errors[4]).toMatch(/^DM Plant, dòng 7: tên công ty dài quá 100 ký tự$/);
    expect(parsed.errors[5]).toBe('DM Trạng thái, dòng 3: trùng mã trạng thái 01 với dòng 2');
    expect(parsed.errors[6]).toBe('DM Trạng thái, dòng 4: thiếu tên trạng thái');
    expect(parsed.errors[7]).toMatch(/^DM Trạng thái, dòng 5: mã trạng thái dài quá 10 ký tự$/);
  });
});

describe('diffPlants', () => {
  it('tells added, removed, renamed and moved plants apart', () => {
    const stored = [plant('6711'), plant('6712'), plant('671V'), plant('6713')];
    const next = [plant('6711', '6710', 'Tên mới'), plant('6712', '6720'), plant('6713'), plant('6721', '6720')];
    const diff = diffPlants(stored, next);
    expect(diff.added.map((entry) => entry.plant)).toEqual(['6721']);
    expect(diff.removed.map((entry) => entry.plant)).toEqual(['671V']);
    expect(diff.changed.map((entry) => entry.plant)).toEqual(['6711', '6712']);
    expect(diff.moved.map((entry) => entry.plant)).toEqual(['6712']);
  });

  it('counts every plant as added when nothing is stored', () => {
    const diff = diffPlants(null, [plant('6711'), plant('6712')]);
    expect(diff.added).toHaveLength(2);
    expect(diff.removed).toEqual([]);
    expect(diff.changed).toEqual([]);
  });

  it('finds nothing to change in the same list', () => {
    const list = [plant('6711'), plant('671V')];
    expect(diffPlants(list, list)).toEqual({ added: [], removed: [], changed: [], moved: [] });
  });
});

describe('diffDepartments', () => {
  const department = (code: string, name = `Bộ phận ${code}`, plantCode = '6711') => ({ plant: plantCode, code, name });

  it('counts added, removed and renamed departments by plant and code', () => {
    const stored = [department('A1'), department('A2'), department('A3')];
    const next = [department('A1'), department('A2', 'Tên mới'), department('A3', 'Bộ phận A3', '6712'), department('A4')];
    expect(diffDepartments(stored, next)).toEqual({ added: 2, removed: 1, renamed: 1 });
  });

  it('counts every department as added when nothing is stored', () => {
    expect(diffDepartments(null, [department('A1')])).toEqual({ added: 1, removed: 0, renamed: 0 });
  });
});
