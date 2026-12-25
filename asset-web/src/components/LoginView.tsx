import { type FormEvent, useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { ApiError, NetworkError, type User, login } from '../lib/api';

function describeLoginError(error: unknown): string {
  if (error instanceof NetworkError) return error.message;
  if (error instanceof ApiError && error.code === 'invalid_credentials') {
    return 'Sai mã đăng nhập hoặc mật khẩu, hoặc tài khoản đã bị khoá.';
  }
  return error instanceof Error ? error.message : 'Không thể đăng nhập.';
}

export function LoginView({ notice, onSignedIn }: { notice: string | null; onSignedIn: (user: User) => void }) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSignedIn(await login(identifier.trim(), password));
    } catch (failure) {
      setError(describeLoginError(failure));
      setBusy(false);
    }
  }

  return (
    <main id="main-content" className="auth">
      <aside className="auth-brand">
        <img src="./casla-logo-white-compact.svg" alt="Casla" width={150} height={48} />
        <div className="auth-pitch">
          <span className="tag">TS-IT-0001</span>
          <h2>Cổng tra cứu tài sản</h2>
          <p>Xem danh sách tài sản, tiến độ kiểm kê theo nhà máy và kỳ, in tem QR ngay trên trình duyệt.</p>
        </div>
        <span className="auth-foot">CASLA Asset Local</span>
      </aside>
      <section className="auth-panel">
        <div className="auth-card">
          <img className="auth-card-logo" src="./casla-logo-compact.svg" alt="Casla" width={120} height={38} />
          <div className="auth-card-head">
            <h1>Đăng nhập</h1>
            <p>Dùng tài khoản nhân viên hoặc quản trị viên để xem danh sách tài sản.</p>
          </div>
          <form onSubmit={submit} className="auth-form">
            {notice ? (
              <div className="notice notice-warning" role="status">
                <span>{notice}</span>
              </div>
            ) : null}
            <label className="auth-field">
              <span className="field-label">Mã đăng nhập</span>
              <input
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                autoComplete="username"
                placeholder="admin hoặc mã nhân viên"
                required
              />
            </label>
            <label className="auth-field">
              <span className="field-label">Mật khẩu</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                placeholder="••••"
                required
              />
            </label>
            {error ? (
              <div className="notice notice-error" role="alert">
                <CircleAlert size={17} strokeWidth={2} aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
