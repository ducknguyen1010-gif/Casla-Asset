import 'dotenv/config';
import os from 'node:os';
import { serve } from '@hono/node-server';
import { createApp } from './index';
import { loadConfig } from './lib/config';
import { SupabaseStore } from './lib/store';

function lanAddresses(): string[] {
  const urls: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const addr of list ?? []) {
      if (addr.family === 'IPv4' && !addr.internal) urls.push(addr.address);
    }
  }
  return urls;
}

async function main() {
  const cfg = loadConfig();
  if (!cfg.supabaseUrl || !cfg.supabaseServiceRoleKey) {
    console.error(
      'Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY. Copy backend/.env.example thành backend/.env rồi điền thông tin Supabase.',
    );
    process.exit(1);
  }

  const store = new SupabaseStore(cfg.supabaseUrl, cfg.supabaseServiceRoleKey);

  const seeded = await store.ensureDefaultAdmin({
    identifier: cfg.defaultAdminId,
    name: cfg.defaultAdminName,
    password: cfg.defaultAdminPassword,
  });
  if (seeded) {
    console.log(
      `[init] Đã tạo tài khoản admin mặc định: ${cfg.defaultAdminId}.`,
    );
  }

  const app = createApp({ store, cfg });
  serve({ fetch: app.fetch, hostname: cfg.host, port: cfg.port }, (info) => {
    const base = `http://127.0.0.1:${info.port}`;
    console.log(`Casla-Asset-Local backend đang chạy tại ${base}`);
    console.log(`  Health check : ${base}/health`);
    console.log(`  Cổng tra cứu : ${base}/portal/`);
    console.log(`  Flutter Web  : ${base}/web/`);
    console.log(`  Tải APK      : ${base}/app/download`);
    for (const ip of lanAddresses()) {
      console.log(`  LAN          : http://${ip}:${info.port}`);
    }
  });
}

main().catch((error) => {
  console.error('Không khởi động được backend:', error);
  process.exit(1);
});
