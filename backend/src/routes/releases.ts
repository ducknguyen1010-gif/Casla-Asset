import crypto from 'node:crypto';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { ApiError, readJson, readQuery } from '../lib/http';
import { sha256Hex } from '../lib/password';
import { downloadPage } from '../releases/page';
import {
  APK_CONTENT_TYPE,
  MAX_APK_BYTES,
  type ReleaseEntry,
  buildTaken,
  deleteApkFile,
  isReleaseFileName,
  keyOf,
  latestOf,
  loadManifest,
  minBuildOf,
  readApkFile,
  releaseFileName,
  saveApkFile,
  saveManifest,
  uploadKey,
} from '../releases/store';
import type { AppEnv } from '../types';

const NOTES_MAX = 2000;
const notesSchema = z.string().trim().max(NOTES_MAX);
const buildSchema = z.coerce.number().int().min(1).max(2_100_000_000);

const publishQuerySchema = z.object({
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, 'must look like 1.2.3'),
  build: buildSchema,
  sha256: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex characters')
    .transform((value) => value.toLowerCase())
    .optional(),
  mandatory: z.enum(['true', 'false']).default('false'),
  notes: notesSchema.default(''),
});

const releaseNotFound = () => new ApiError(404, 'not_found', 'Release not found.');

function buildParam(value: string): number {
  const parsed = buildSchema.safeParse(value);
  if (!parsed.success || !/^\d+$/.test(value)) throw releaseNotFound();
  return parsed.data;
}

function toDto(c: Context<AppEnv>, { key: _key, ...entry }: ReleaseEntry) {
  return { ...entry, download_url: `${new URL(c.req.url).origin}/app/download/${entry.file}` };
}

const pageUrl = (c: Context<AppEnv>) => `${new URL(c.req.url).origin}/app/download`;

async function publish(c: Context<AppEnv>, actor: { userId: string | null; label: string }) {
  const query = readQuery(c, publishQuerySchema);
  const releasesDir = c.get('cfg').releasesDir;
  const manifest = await loadManifest(releasesDir);
  if (buildTaken(manifest, query.build)) {
    throw new ApiError(409, 'release_exists', 'This build number has already been published. Publish under a new one.');
  }

  const buffer = new Uint8Array(await c.req.arrayBuffer());
  if (buffer.byteLength === 0) {
    throw new ApiError(400, 'invalid_request', 'Send the APK file as the request body.');
  }
  if (buffer.byteLength > MAX_APK_BYTES) {
    throw new ApiError(413, 'payload_too_large', 'The APK is larger than 100 MB.');
  }

  const actualSha = sha256Hex(buffer);
  if (query.sha256 && query.sha256 !== actualSha) {
    throw new ApiError(400, 'checksum_mismatch', 'The file does not match the SHA-256 that was sent.');
  }

  const file = releaseFileName(query.version, query.build);
  const key = uploadKey(file);
  await saveApkFile(releasesDir, key, buffer);

  const now = Date.now();
  const entry: ReleaseEntry = {
    version: query.version,
    build: query.build,
    notes: query.notes,
    mandatory: query.mandatory === 'true',
    size: buffer.byteLength,
    sha256: actualSha,
    file,
    key,
    released_at: now,
    released_by: actor.label,
  };
  await saveManifest(releasesDir, [...manifest.releases, entry], manifest.retired);

  await c.get('db').writeAudit({
    actorUserId: actor.userId,
    action: 'app_release.publish',
    targetType: 'app_release',
    targetId: String(entry.build),
    detail: { version: entry.version, build: entry.build, mandatory: entry.mandatory, size: entry.size, by: actor.label },
    now,
  });
  return c.json({ release: toDto(c, entry) }, 201);
}

// --- /app: public ------------------------------------------------------------------------

export const appReleases = new Hono<AppEnv>();

appReleases.get('/version', async (c) => {
  const { releases } = await loadManifest(c.get('cfg').releasesDir);
  const latest = latestOf(releases);
  return c.json({
    latest: latest ? toDto(c, latest) : null,
    min_build: minBuildOf(releases),
    download_page_url: pageUrl(c),
  });
});

appReleases.get('/download', async (c) => {
  const { releases } = await loadManifest(c.get('cfg').releasesDir);
  c.header('Cache-Control', 'no-store');
  const nonce = crypto.randomUUID().replaceAll('-', '');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.html(downloadPage(releases, new URL('/app/download', c.req.url).toString(), nonce));
});

appReleases.get('/download/latest.apk', async (c) => {
  const latest = latestOf((await loadManifest(c.get('cfg').releasesDir)).releases);
  if (!latest) throw releaseNotFound();
  return c.redirect(`/app/download/${latest.file}`, 302);
});

appReleases.get('/download/:file', async (c) => {
  const file = c.req.param('file');
  if (!isReleaseFileName(file)) throw releaseNotFound();
  const releasesDir = c.get('cfg').releasesDir;
  const entry = (await loadManifest(releasesDir)).releases.find((published) => published.file === file);
  if (!entry) throw releaseNotFound();
  const buffer = await readApkFile(releasesDir, keyOf(entry));
  if (!buffer) throw releaseNotFound();
  return new Response(new Uint8Array(buffer), {
    headers: {
      'Content-Type': APK_CONTENT_TYPE,
      'Content-Length': String(buffer.byteLength),
      'Content-Disposition': `attachment; filename="${file}"`,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

// --- /admin/app-releases -----------------------------------------------------------------

export const releasesAdmin = new Hono<AppEnv>();

releasesAdmin.get('/', async (c) => {
  const { releases } = await loadManifest(c.get('cfg').releasesDir);
  return c.json({
    releases: releases.map((entry) => toDto(c, entry)),
    min_build: minBuildOf(releases),
    download_page_url: pageUrl(c),
  });
});

releasesAdmin.post('/', async (c) => {
  const userId = c.get('auth').sub;
  const admin = await c.get('db').findUserById(userId);
  return publish(c, { userId, label: admin?.identifier ?? 'admin' });
});

const updateSchema = z
  .object({ notes: notesSchema.optional(), mandatory: z.boolean().optional() })
  .refine((value) => value.notes !== undefined || value.mandatory !== undefined, { message: 'nothing to change' });

releasesAdmin.patch('/:build', async (c) => {
  const build = buildParam(c.req.param('build'));
  const body = await readJson(c, updateSchema);
  const releasesDir = c.get('cfg').releasesDir;
  const manifest = await loadManifest(releasesDir);
  const current = manifest.releases.find((entry) => entry.build === build);
  if (!current) throw releaseNotFound();

  const updated: ReleaseEntry = {
    ...current,
    notes: body.notes ?? current.notes,
    mandatory: body.mandatory ?? current.mandatory,
  };
  await saveManifest(
    releasesDir,
    manifest.releases.map((entry) => (entry === current ? updated : entry)),
    manifest.retired,
  );
  await c.get('db').writeAudit({
    actorUserId: c.get('auth').sub,
    action: 'app_release.update',
    targetType: 'app_release',
    targetId: String(build),
    detail: { version: updated.version, build, mandatory: updated.mandatory, changed: Object.keys(body) },
  });
  return c.json({ release: toDto(c, updated) });
});

releasesAdmin.delete('/:build', async (c) => {
  const build = buildParam(c.req.param('build'));
  const releasesDir = c.get('cfg').releasesDir;
  const manifest = await loadManifest(releasesDir);
  const current = manifest.releases.find((entry) => entry.build === build);
  if (!current) throw releaseNotFound();

  await saveManifest(
    releasesDir,
    manifest.releases.filter((entry) => entry !== current),
    [...manifest.retired, build],
  );
  await deleteApkFile(releasesDir, keyOf(current));
  await c.get('db').writeAudit({
    actorUserId: c.get('auth').sub,
    action: 'app_release.delete',
    targetType: 'app_release',
    targetId: String(build),
    detail: { version: current.version, build },
  });
  return c.json({ ok: true });
});
