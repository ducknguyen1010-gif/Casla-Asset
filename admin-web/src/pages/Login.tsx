import { type FormEvent, useState } from 'react';
import { ErrorNote, Field } from '../components/ui';
import { type User, changeOwnPassword, login } from '../lib/api';
import { MIN_PASSWORD_LENGTH, passwordLength, samePassword } from '../lib/kdf';
import { describeError } from '../lib/messages';

export function LoginPage({ onSignedIn, notice }: { onSignedIn: (user: User) => void; notice: string | null }) {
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
      setError(describeError(failure));
      setBusy(false);
    }
  }

  return (
    <main className="center">
      <div className="card stack">
        <h1>Quản trị Casla Asset</h1>
        <form onSubmit={submit} className="stack">
          {notice && <p className="note note-warn">{notice}</p>}
          <Field label="Mã định danh">
            <input
              className="input"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              autoComplete="username"
              required
            />
          </Field>
          <Field label="Mật khẩu">
            <input
              className="input"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
          </Field>
          <ErrorNote message={error} />
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
          </button>
        </form>
      </div>
    </main>
  );
}

export function ChangePasswordForm(props: {
  user: User;
  forced: boolean;
  onDone: (user: User) => void;
  onCancel?: () => void;
}) {
  const [oldPassword, setOldPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!samePassword(password, confirm)) return setError('Hai lần nhập mật khẩu mới không giống nhau.');
    if (samePassword(password, oldPassword)) return setError('Mật khẩu mới phải khác mật khẩu hiện tại.');
    if (passwordLength(password) < MIN_PASSWORD_LENGTH) {
      return setError(`Mật khẩu phải dài ít nhất ${MIN_PASSWORD_LENGTH} ký tự.`);
    }
    setBusy(true);
    setError(null);
    try {
      props.onDone(await changeOwnPassword(props.user.identifier, oldPassword, password));
    } catch (failure) {
      setError(describeError(failure));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      {props.forced && (
        <p className="note note-warn">Bạn đang dùng mật khẩu tạm. Hãy đặt mật khẩu mới để tiếp tục.</p>
      )}
      <Field label={props.forced ? 'Mật khẩu tạm' : 'Mật khẩu hiện tại'}>
        <input
          className="input"
          type="password"
          value={oldPassword}
          onChange={(event) => setOldPassword(event.target.value)}
          autoComplete="current-password"
          required
        />
      </Field>
      <Field label="Mật khẩu mới" hint={`Ít nhất ${MIN_PASSWORD_LENGTH} ký tự`}>
        <input
          className="input"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          minLength={MIN_PASSWORD_LENGTH}
          autoComplete="new-password"
          required
        />
      </Field>
      <Field label="Nhập lại mật khẩu mới">
        <input
          className="input"
          type="password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          autoComplete="new-password"
          required
        />
      </Field>
      <ErrorNote message={error} />
      <div className="row row-end">
        {props.onCancel && (
          <button type="button" className="button" onClick={props.onCancel} disabled={busy}>
            Huỷ
          </button>
        )}
        <button type="submit" className="button button-primary" disabled={busy}>
          {busy ? 'Đang đổi…' : 'Đổi mật khẩu'}
        </button>
      </div>
    </form>
  );
}
