import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { ensureLanCert } from './scripts/lan-cert.mjs';

const { key, cert } = ensureLanCert({
  certDir: path.join(import.meta.dirname, '.cert'),
});

// Serves admin-web over HTTPS on all interfaces so browsers on other LAN machines can
// access Web Crypto (crypto.subtle). Keep vite.config.ts untouched for localhost dev.
export default defineConfig({
  plugins: [react()],
  server: { host: '0.0.0.0', port: 5173, strictPort: true, https: { key, cert } },
  preview: { host: '0.0.0.0', port: 5173, strictPort: true, https: { key, cert } },
});
