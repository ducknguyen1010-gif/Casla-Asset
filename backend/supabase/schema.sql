-- Casla-Asset-Local: Schema PostgreSQL cho Supabase Cloud
--
-- Cách chạy:
--   1. Mở Supabase Dashboard -> SQL Editor -> New query
--   2. Dán toàn bộ nội dung file này rồi bấm Run
--
-- Lưu ý:
--   Backend Node.js local kết nối bằng Secret / SUPABASE_SERVICE_ROLE_KEY (bỏ qua RLS).
--   RLS được bật trên cả 6 bảng mà không tạo policy cho anon/authenticated để khoá truy cập public.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Người dùng
CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  company_code text NOT NULL DEFAULT '*',
  password_hash text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT false,
  disabled_at bigint,
  deleted_at bigint,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS users_identifier_lower_uq
  ON public.users (lower(identifier));

-- 2. Phiên đăng nhập (dùng refresh token đơn giản, sống lâu)
CREATE TABLE IF NOT EXISTS public.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  client_type text NOT NULL CHECK (client_type IN ('mobile', 'admin_web', 'web')),
  device_name text NOT NULL,
  refresh_token text NOT NULL UNIQUE,
  created_at bigint NOT NULL,
  last_seen_at bigint NOT NULL,
  expires_at bigint NOT NULL,
  revoked_at bigint,
  pending_rows integer,
  pending_reported_at bigint
);

CREATE INDEX IF NOT EXISTS sessions_user_idx
  ON public.sessions (user_id);

-- 3. Danh mục dùng chung (DM Plant, DM Trạng thái, BP sử dụng) - luôn có 1 dòng id = 1
CREATE TABLE IF NOT EXISTS public.master_data (
  id integer PRIMARY KEY CHECK (id = 1),
  plants jsonb NOT NULL DEFAULT '[]'::jsonb,
  statuses jsonb NOT NULL DEFAULT '[]'::jsonb,
  departments jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_by uuid REFERENCES public.users (id),
  updated_at bigint NOT NULL
);

-- 4. Dữ liệu sổ sách (sheet DataKK) theo từng plant và kỳ (thay cho file Excel trên OneDrive)
CREATE TABLE IF NOT EXISTS public.inventory_books (
  plant text NOT NULL,
  period text NOT NULL,
  etag text NOT NULL,
  values jsonb NOT NULL,
  row_count integer NOT NULL DEFAULT 0,
  updated_by uuid REFERENCES public.users (id),
  updated_at bigint NOT NULL,
  PRIMARY KEY (plant, period)
);

-- 5. Dòng kiểm kê đã ghi nhận (21 cột A..U trong JSONB cells)
CREATE TABLE IF NOT EXISTS public.inventory_rows (
  plant text NOT NULL,
  period text NOT NULL,
  transaction_id text NOT NULL,
  seq integer NOT NULL,
  cells jsonb NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  received_at bigint NOT NULL,
  PRIMARY KEY (plant, period, transaction_id)
);

CREATE INDEX IF NOT EXISTS inventory_rows_period_seq_idx
  ON public.inventory_rows (plant, period, seq);

-- 6. Nhật ký hoạt động
CREATE TABLE IF NOT EXISTS public.audit_log (
  id bigserial PRIMARY KEY,
  actor_user_id uuid,
  action text NOT NULL,
  target_type text,
  target_id text,
  detail jsonb,
  created_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS audit_log_action_id_idx
  ON public.audit_log (action, id DESC);

-- Bật RLS (không tạo policy public: chỉ service_role / secret key từ backend local truy cập được)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.master_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

-- 7. Hình ảnh tài sản
CREATE TABLE IF NOT EXISTS public.asset_media (
  asset_code text PRIMARY KEY,
  image_url text NOT NULL,
  caption text,
  updated_at bigint NOT NULL
);

ALTER TABLE public.asset_media ENABLE ROW LEVEL SECURITY;

-- Also apply access_policy.sql after this script.
