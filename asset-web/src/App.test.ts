import { afterEach, expect, it, vi } from 'vitest';
import { sessionPhase } from './App';
import { changePassword, getPeriods, login, refreshSession } from './lib/api';

afterEach(() => vi.unstubAllGlobals());

it('chặn phiên mật khẩu tạm cả sau tải lại và dùng token mới để lấy kỳ', async () => {
  const user = { identifier: 'test', must_change_password: true };
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { setItem: storage.set.bind(storage), getItem: storage.get.bind(storage) });
  vi.stubGlobal('navigator', { userAgent: 'test' });
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ user, access_token: 'first', refresh_token: 'one' }))
    .mockResolvedValueOnce(Response.json({ user, access_token: 'temporary', refresh_token: 'two' }))
    .mockResolvedValueOnce(Response.json({ user: { ...user, must_change_password: false }, access_token: 'ready' }))
    .mockResolvedValueOnce(Response.json({ periods: [] }));
  vi.stubGlobal('fetch', fetch);

  expect(sessionPhase(await login('test', 'temp')).kind).toBe('changePassword');
  expect(sessionPhase(await refreshSession()).kind).toBe('changePassword');
  expect(sessionPhase(await changePassword('temp', 'next')).kind).toBe('signedIn');
  expect(fetch).toHaveBeenNthCalledWith(3, expect.stringMatching(/\/auth\/change-password$/), expect.objectContaining({
    method: 'POST', body: JSON.stringify({ old_password: 'temp', new_password: 'next' }),
    headers: expect.objectContaining({ Authorization: 'Bearer temporary' }),
  }));
  expect([...storage.values()]).toEqual(['two']);
  await getPeriods();
  expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/\/inventory\/periods$/), expect.objectContaining({
    headers: expect.objectContaining({ Authorization: 'Bearer ready' }),
  }));
});
