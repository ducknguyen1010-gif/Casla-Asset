import { beforeEach, describe, expect, it, vi } from 'vitest';

const REFRESH_KEY = 'admin-web.refresh-token';
const user = { id: 'u-1', identifier: 'admin', name: 'Admin', role: 'admin', company_code: '*' };

type Reply = { status: number; body: unknown };

function serve(routes: Record<string, (body: unknown) => Reply>) {
  const calls: { path: string; auth: string | undefined; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ path, auth: (init.headers as Record<string, string>)?.Authorization, body });
    const reply = routes[path]?.(body) ?? { status: 404, body: { error: { code: 'not_found', message: '' } } };
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
  return calls;
}

const error = (status: number, code: string): Reply => ({ status, body: { error: { code, message: code } } });

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  const stored = new Map<string, string>([[REFRESH_KEY, 'refresh-1']]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
});

describe('admin-web simplified api client', () => {
  it('logs in directly with identifier and password (no prelogin)', async () => {
    const calls = serve({
      '/auth/login': () => ({ status: 200, body: { access_token: 'acc-1', refresh_token: 'ref-1', user } }),
    });
    const api = await import('./api');
    const result = await api.login('admin', 'test-only-admin');
    expect(result.identifier).toBe('admin');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe('/auth/login');
    expect(calls[0]?.body).toMatchObject({ identifier: 'admin', password: 'test-only-admin', client_type: 'admin_web' });
  });

  it('ends the session on session_invalid during changeOwnPassword', async () => {
    serve({
      '/auth/refresh': () => ({ status: 200, body: { access_token: 'acc-1', refresh_token: 'ref-1', user } }),
      '/auth/change-password': () => error(401, 'session_invalid'),
    });
    const api = await import('./api');
    let ended = 0;
    api.onSessionEnded(() => ended++);
    await expect(api.changeOwnPassword('admin', 'old1', 'new1')).rejects.toMatchObject({ code: 'session_invalid' });
    expect(ended).toBe(1);
    expect(api.hasStoredSession()).toBe(false);
  });
});
