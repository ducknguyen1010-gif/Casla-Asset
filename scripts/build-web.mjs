// `npm run build:web`: builds the inventory app for browsers (iPhone users have no installed
// app) into backend/public/web, which the Worker serves at /web/ as static assets.
//
// The page calls the API on the address it was served from, so no API_BASE_URL is baked in.
// `--no-web-resources-cdn` keeps Flutter's own runtime (CanvasKit) in the build instead of
// loading it from Google's CDN.
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const mobile = fileURLToPath(new URL('../mobile/', import.meta.url));
const out = fileURLToPath(new URL('../backend/public/web/', import.meta.url));

rmSync(out, { recursive: true, force: true });
const result = spawnSync(
  'flutter',
  ['build', 'web', '--release', '--base-href', '/web/', '--no-web-resources-cdn', '-o', out, ...process.argv.slice(2)],
  { cwd: mobile, stdio: 'inherit', shell: process.platform === 'win32' },
);
if (result.status !== 0) process.exit(result.status ?? 1);
if (!existsSync(`${out}main.dart.js`)) {
  console.error('The build finished without main.dart.js.');
  process.exit(1);
}
console.log(`Web app built into ${out}`);
