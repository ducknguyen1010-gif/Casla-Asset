import { type FormEvent, useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { ApiError, NetworkError, type User, changePassword, login, logout } from '../lib/api';

function describeLoginError(error: unknown): string {
  if (error instanceof NetworkError) return error.message;
  if (error instanceof ApiError && error.code === 'invalid_credentials') {
    return 'Sai mã đăng nhập hoặc mật khẩu, hoặc tài khoản đã bị khoá.';
  }
  return error instanceof Error ? error.message : 'Không thể đăng nhập.';
}

export function LoginView({ notice, user, onSignedIn }: { notice: string | null; user?: User; onSignedIn: (user: User) => void }) {
  const [identifier, setIdentifier] = useState(user?.identifier ?? '');
  const [password, setPassword] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (user) {
      const length = [...next.normalize()].length;
      if (length < 4 || length > 128) return setError('Mật khẩu mới cần từ 4 đến 128 ký tự.');
      if (next.normalize() === password.normalize()) return setError('Mật khẩu mới phải khác mật khẩu tạm.');
      if (next !== confirmation) return setError('Mật khẩu xác nhận chưa khớp.');
    }
    setBusy(true);
    setError(null);
    try {
      onSignedIn(user ? await changePassword(password, next) : await login(identifier.trim(), password));
    } catch (failure) {
      if (!user || failure instanceof NetworkError) setError(describeLoginError(failure));
      else if (failure instanceof ApiError && failure.code === 'invalid_credentials') setError('Mật khẩu tạm chưa đúng.');
      else setError('Không thể đổi mật khẩu. Vui lòng thử lại.');
    } finally {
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
            <h1>{user ? 'Đổi mật khẩu' : 'Đăng nhập'}</h1>
            <p>{user ? 'Nhập lại mật khẩu tạm và đặt mật khẩu mới từ 4 đến 128 ký tự để tiếp tục.'
              : 'Dùng tài khoản nhân viên hoặc quản trị viên để xem danh sách tài sản.'}</p>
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
                readOnly={!!user}
                onChange={(event) => setIdentifier(event.target.value)}
                autoComplete="username"
                required
              />
            </label>
            <label className="auth-field">
              <span className="field-label">{user ? 'Mật khẩu tạm' : 'Mật khẩu'}</span>
              <input
                autoFocus={!!user}
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
            </label>
            {user && <>
              <label className="auth-field">
                <span className="field-label">Mật khẩu mới</span>
                <input type="password" autoComplete="new-password" required value={next}
                  onChange={event => setNext(event.target.value)} />
              </label>
              <label className="auth-field">
                <span className="field-label">Xác nhận mật khẩu mới</span>
                <input type="password" autoComplete="new-password" required value={confirmation}
                  onChange={event => setConfirmation(event.target.value)} />
              </label>
            </>}
            {error ? (
              <div className="notice notice-error" role="alert">
                <CircleAlert size={17} strokeWidth={2} aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {user ? (busy ? 'Đang lưu…' : 'Đổi mật khẩu và tiếp tục') : (busy ? 'Đang đăng nhập…' : 'Đăng nhập')}
            </button>
            {user && <button type="button" className="btn" disabled={busy} onClick={() => {
              setBusy(true);
              void logout().catch(() => setError('Không thể đăng xuất.'));
            }}>Đăng xuất</button>}
          </form>
        </div>
      </section>
    </main>
  );
}
