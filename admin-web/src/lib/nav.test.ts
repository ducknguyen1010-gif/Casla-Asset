import { expect, it } from 'vitest';
import { NAV, findPage } from './nav';

it('mỗi địa chỉ mở đúng một trang, địa chỉ lạ về trang Người dùng', () => {
  const ids = NAV.flatMap(group => group.items.map(page => page.id));
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(findPage('#/' + id).page.id).toBe(id);
  expect(findPage('#/departments').group).toBe('Danh mục');
  expect(findPage('').page.id).toBe('users');
  expect(findPage('#/khong-co').page.id).toBe('users');
});
