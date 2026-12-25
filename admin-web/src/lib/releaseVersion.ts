// Helpers for the release form. The server cannot look inside an APK, so the version and
// build typed here must be the ones the file was built with; these keep typos out.

export const VERSION_PATTERN = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
export const MAX_APK_BYTES = 100 * 1024 * 1024;

/**
 * Version and build from a file named by the release pipeline, e.g.
 * `casla-kiemke-1.2.0-5.apk` or `app-1.2.0+5.apk`. Null when the name carries neither.
 */
export function versionFromFileName(name: string): { version: string; build: number } | null {
  const match = /(\d{1,4}\.\d{1,4}\.\d{1,4})[-+_](\d{1,10})\.apk$/i.exec(name);
  if (!match) return null;
  return { version: match[1]!, build: Number(match[2]) };
}

/** Negative, zero or positive as `a` is older than, equal to or newer than `b`. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < 3; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export interface ReleaseFormInput {
  file: File | null;
  version: string;
  build: string;
}

/** Why the form cannot be sent, in Vietnamese, or null when it can. */
export function releaseFormError(
  input: ReleaseFormInput,
  latest: { version: string; build: number } | null,
): string | null {
  if (!input.file) return 'Chọn file APK.';
  if (!/\.apk$/i.test(input.file.name)) return 'File phải có đuôi .apk.';
  if (input.file.size > MAX_APK_BYTES) return 'File APK lớn hơn 100 MB.';
  if (!VERSION_PATTERN.test(input.version)) return 'Phiên bản phải có dạng 1.2.3.';
  const build = Number(input.build);
  if (!/^\d+$/.test(input.build) || build < 1) return 'Số build phải là số nguyên dương.';
  if (latest && build <= latest.build) return `Số build phải lớn hơn bản mới nhất (${latest.build}).`;
  if (latest && compareVersions(input.version, latest.version) < 0) {
    return `Phiên bản không được thấp hơn bản mới nhất (${latest.version}).`;
  }
  return null;
}

export function formatSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
