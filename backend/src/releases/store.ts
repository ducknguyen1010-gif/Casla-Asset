import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ApiError } from '../lib/http';

export interface ReleaseEntry {
  version: string;
  build: number;
  notes: string;
  mandatory: boolean;
  size: number;
  sha256: string;
  file: string;
  key?: string;
  released_at: number;
  released_by: string;
}

export interface Manifest {
  releases: ReleaseEntry[];
  retired: number[];
}

const MANIFEST_FILE = 'manifest.json';
const FILE_PATTERN = /^casla-kiemke-\d+\.\d+\.\d+-\d+\.apk$/;

export const APK_CONTENT_TYPE = 'application/vnd.android.package-archive';
export const MAX_APK_BYTES = 100 * 1024 * 1024;

export const releaseFileName = (version: string, build: number) => `casla-kiemke-${version}-${build}.apk`;
export const isReleaseFileName = (name: string) => FILE_PATTERN.test(name);
export const keyOf = (entry: ReleaseEntry) => entry.key ?? `apk/${entry.file}`;
export const uploadKey = (file: string) => `apk/${crypto.randomUUID()}/${file}`;

export const buildTaken = (manifest: Manifest, build: number) =>
  manifest.releases.some((entry) => entry.build === build) || manifest.retired.includes(build);

export const latestOf = (releases: ReleaseEntry[]): ReleaseEntry | null =>
  releases.reduce<ReleaseEntry | null>((best, entry) => (best === null || entry.build > best.build ? entry : best), null);

export const minBuildOf = (releases: ReleaseEntry[]): number =>
  releases.reduce((min, entry) => (entry.mandatory && entry.build > min ? entry.build : min), 0);

function safePath(rootDir: string, relativeKey: string): string {
  const resolved = path.resolve(rootDir, relativeKey);
  const rootResolved = path.resolve(rootDir);
  if (!resolved.startsWith(rootResolved + path.sep)) {
    throw new ApiError(400, 'invalid_request', 'Invalid file path.');
  }
  return resolved;
}

export async function loadManifest(releasesDir: string): Promise<Manifest> {
  try {
    const raw = await fs.readFile(path.join(releasesDir, MANIFEST_FILE), 'utf8');
    const data = JSON.parse(raw) as { releases?: ReleaseEntry[]; retired?: unknown };
    return {
      releases: Array.isArray(data.releases) ? data.releases : [],
      retired: Array.isArray(data.retired) ? data.retired.filter((build): build is number => Number.isInteger(build)) : [],
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { releases: [], retired: [] };
    }
    throw error;
  }
}

export async function saveManifest(releasesDir: string, releases: ReleaseEntry[], retired: number[]): Promise<void> {
  await fs.mkdir(releasesDir, { recursive: true });
  const sorted = [...releases].sort((a, b) => b.build - a.build);
  const payload = JSON.stringify({ releases: sorted, retired: [...new Set(retired)].sort((a, b) => a - b) }, null, 2);
  const target = path.join(releasesDir, MANIFEST_FILE);
  const tmp = `${target}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmp, payload, 'utf8');
  await fs.rename(tmp, target);
}

export async function saveApkFile(releasesDir: string, key: string, data: Uint8Array): Promise<void> {
  const target = safePath(releasesDir, key);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, data);
}

export async function readApkFile(releasesDir: string, key: string): Promise<Buffer | null> {
  const target = safePath(releasesDir, key);
  try {
    return await fs.readFile(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function deleteApkFile(releasesDir: string, key: string): Promise<void> {
  const target = safePath(releasesDir, key);
  await fs.rm(target, { force: true });
}
