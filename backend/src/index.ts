import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { requireAuth } from './auth/middleware';
import type { AppConfig } from './lib/config';
import { ApiError } from './lib/http';
import type { Store } from './lib/store';
import { MAX_APK_BYTES } from './releases/store';
import admin from './routes/admin';
import auth, { me } from './routes/auth';
import inventory from './routes/inventory';
import { appReleases } from './routes/releases';
import type { AppEnv } from './types';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
};

function mountStaticSpa(app: Hono<AppEnv>, prefix: string, rootDir: string, missingMessage: string) {
  const base = prefix.replace(/\/+$/, '');
  const withSlash = `${base}/`;
  const resolvedRoot = path.resolve(rootDir);

  app.get(base, (c) => c.redirect(withSlash, 302));
  app.get(`${base}/*`, async (c) => {
    const reqPath = c.req.path.slice(withSlash.length) || 'index.html';
    const resolved = path.resolve(resolvedRoot, reqPath);
    if (!resolved.startsWith(resolvedRoot + path.sep) && resolved !== resolvedRoot) {
      return c.text('Forbidden', 403);
    }
    try {
      const stat = await fs.stat(resolved);
      const filePath = stat.isDirectory() ? path.join(resolved, 'index.html') : resolved;
      const content = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      return new Response(new Uint8Array(content), {
        status: 200,
        headers: { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' },
      });
    } catch {
      try {
        const index = await fs.readFile(path.join(resolvedRoot, 'index.html'));
        return new Response(new Uint8Array(index), {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      } catch {
        return c.text(missingMessage, 404);
      }
    }
  });
}

export function createApp(deps: { store: Store; cfg: AppConfig; webDir?: string; portalDir?: string }) {
  const app = new Hono<AppEnv>();
  const webRoot = deps.webDir ?? path.join(process.cwd(), 'public', 'web');
  const portalRoot = deps.portalDir ?? path.join(process.cwd(), 'public', 'portal');
  const imagesRoot = path.resolve(path.join(process.cwd(), 'public', 'asset-images'));

  app.use('*', async (c, next) => {
    c.set('db', deps.store);
    c.set('cfg', deps.cfg);
    await next();
  });

  // Open CORS for local / LAN usage.
  app.use(
    '*',
    cors({
      origin: (origin) => origin || '*',
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type', 'If-None-Match'],
      exposeHeaders: ['ETag', 'Content-Disposition'],
      maxAge: 600,
    }),
  );

  const tooLarge = () => {
    throw new ApiError(413, 'payload_too_large', 'The request body is too large.');
  };
  const jsonBodyLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge });
  const bookBodyLimit = bodyLimit({ maxSize: 15 * 1024 * 1024, onError: tooLarge });
  const apkBodyLimit = bodyLimit({ maxSize: MAX_APK_BYTES, onError: tooLarge });

  app.use('*', (c, next) => {
    if (c.req.method === 'POST' && c.req.path === '/admin/app-releases') return apkBodyLimit(c, next);
    if (c.req.method === 'PUT' && c.req.path.startsWith('/admin/books/')) return bookBodyLimit(c, next);
    return jsonBodyLimit(c, next);
  });

  app.get('/health', (c) => c.json({ ok: true, mode: 'local-supabase' }));
  app.get('/', (c) => c.redirect('/portal/', 302));

  app.route('/auth', auth);
  app.route('/me', me);
  app.route('/admin', admin);
  app.route('/app', appReleases);

  app.use('/inventory/*', requireAuth());
  app.route('/inventory', inventory);

  app.get('/asset-images/*', async (c) => {
    const reqPath = decodeURIComponent(c.req.path.slice('/asset-images/'.length));
    const resolved = path.resolve(imagesRoot, reqPath);
    if (!resolved.startsWith(imagesRoot + path.sep)) {
      return c.text('Forbidden', 403);
    }
    try {
      const content = await fs.readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();
      return new Response(new Uint8Array(content), {
        status: 200,
        headers: {
          'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    } catch {
      return c.text('Not found', 404);
    }
  });

  mountStaticSpa(app, '/web', webRoot, 'Web kiểm kê chưa được build. Chạy `npm run build:web` từ thư mục gốc.');
  mountStaticSpa(app, '/portal', portalRoot, 'Cổng tra cứu tài sản chưa được build. Chạy `npm run build:portal` từ thư mục gốc.');

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'No such endpoint.' } }, 404));

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      if (error.retryAfterSeconds !== undefined) c.header('Retry-After', String(error.retryAfterSeconds));
      return c.json(
        { error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } },
        error.status,
      );
    }
    console.error(
      JSON.stringify({
        message: 'unhandled error',
        error: error instanceof Error ? error.message : String(error),
        method: c.req.method,
        path: c.req.path,
      }),
    );
    return c.json({ error: { code: 'internal', message: 'Internal server error.' } }, 500);
  });

  return app;
}
