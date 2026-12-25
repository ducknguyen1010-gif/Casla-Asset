import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const portalDir = fileURLToPath(new URL('../asset-web/', import.meta.url));
const distDir = fileURLToPath(new URL('../asset-web/dist/', import.meta.url));
const outDir = fileURLToPath(new URL('../backend/public/portal/', import.meta.url));

const result = spawnSync('npm', ['--prefix', portalDir, 'run', 'build'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (result.status !== 0) process.exit(result.status ?? 1);
if (!existsSync(`${distDir}index.html`)) {
  console.error('Build finished without dist/index.html');
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
cpSync(distDir, outDir, { recursive: true });
console.log(`Asset portal built into ${outDir}`);
