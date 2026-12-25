import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The admin web is a local tool: it is served on this machine only and never deployed.
// The port is fixed because the Worker's ADMIN_ORIGINS allow-list names it.
export default defineConfig({
  plugins: [react()],
  server: { host: 'localhost', port: 5173, strictPort: true },
  preview: { host: 'localhost', port: 5173, strictPort: true },
});
