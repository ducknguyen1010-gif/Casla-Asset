import { describe, expect, it } from 'vitest';
import { compareVersions, releaseFormError, versionFromFileName } from './releaseVersion';

const apk = (name: string, size = 10) => new File([new Uint8Array(size)], name);

describe('versionFromFileName', () => {
  it('reads the names the release pipeline produces', () => {
    expect(versionFromFileName('casla-kiemke-1.2.0-5.apk')).toEqual({ version: '1.2.0', build: 5 });
    expect(versionFromFileName('app-10.0.3+42.APK')).toEqual({ version: '10.0.3', build: 42 });
  });

  it('gives up on names without a version and build', () => {
    expect(versionFromFileName('app-release.apk')).toBeNull();
    expect(versionFromFileName('casla-1.2.0.apk')).toBeNull();
  });
});

describe('compareVersions', () => {
  it('compares number by number, not as text', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('2.0.0', '10.0.0')).toBeLessThan(0);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
  });
});

describe('releaseFormError', () => {
  const latest = { version: '1.2.0', build: 5 };

  it('accepts a newer build of the same or a higher version', () => {
    expect(releaseFormError({ file: apk('a.apk'), version: '1.2.0', build: '6' }, latest)).toBeNull();
    expect(releaseFormError({ file: apk('a.apk'), version: '1.0.0', build: '1' }, null)).toBeNull();
  });

  it('refuses a build that is not newer, a lower version and malformed input', () => {
    expect(releaseFormError({ file: apk('a.apk'), version: '1.3.0', build: '5' }, latest)).toContain('lớn hơn');
    expect(releaseFormError({ file: apk('a.apk'), version: '1.1.9', build: '6' }, latest)).toContain('thấp hơn');
    expect(releaseFormError({ file: apk('a.apk'), version: '1.2', build: '6' }, latest)).toContain('1.2.3');
    expect(releaseFormError({ file: apk('a.apk'), version: '1.2.1', build: '6.5' }, latest)).toContain('số nguyên');
    expect(releaseFormError({ file: apk('a.zip'), version: '1.2.1', build: '6' }, latest)).toContain('.apk');
    expect(releaseFormError({ file: null, version: '1.2.1', build: '6' }, latest)).toContain('Chọn file');
  });
});
