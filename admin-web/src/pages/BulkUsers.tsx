import { CompanyScope } from '../components/CompanyScope';
import { type ReactNode, useEffect, useState } from 'react';
import { Badge, ErrorNote, Modal, PasswordChoice, type PasswordChoiceValue, resolvePassword } from '../components/ui';
import { COMPANY_CODE_PATTERN, type User, deleteUser, resetPassword, updateUser } from '../lib/api';
import { downloadTextFile, toCsv } from '../lib/importFile';
import { generateTempPassword } from '../lib/kdf';
import { describeError } from '../lib/messages';
import { settlePooled } from '../lib/pool';

export type BulkAction = 'reset' | 'company' | 'disable' | 'enable' | 'delete';

// Each user is one ordinary request to the existing endpoint, so every change keeps its own
// audit line and its own last-administrator check. A few run at once.
const CONCURRENCY = Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2));
const NAMES_SHOWN = 8;

const COPY: Record<
  BulkAction,
  { title: string; confirm: string; danger: boolean; consequence: string; succeeded: string }
> = {
  reset: {
    title: 'Đặt lại mật khẩu hàng loạt',
    confirm: 'Đặt lại mật khẩu',
    danger: false,
    consequence:
      'Mọi thiết bị của những người này sẽ bị đăng xuất, và họ phải đổi mật khẩu ngay sau khi đăng nhập lại.',
    succeeded: 'Đã đặt lại',
  },
  company: {
    title: 'Đổi phạm vi công ty hàng loạt',
    confirm: 'Đổi phạm vi công ty',
    danger: false,
    consequence:
      'Phạm vi mới áp dụng trên Portal và app kiểm kê khi tải lại dữ liệu. Vai trò quản trị không thay đổi.',
    succeeded: 'Đã đổi',
  },
  disable: {
    title: 'Khoá hàng loạt',
    confirm: 'Khoá',
    danger: true,
    consequence:
      'Mọi thiết bị của những người này sẽ bị đăng xuất và họ không đăng nhập lại được cho tới khi bạn mở khoá.',
    succeeded: 'Đã khoá',
  },
  enable: {
    title: 'Mở khoá hàng loạt',
    confirm: 'Mở khoá',
    danger: false,
    consequence: 'Những người này đăng nhập lại được bằng mật khẩu hiện có của họ.',
    succeeded: 'Đã mở khoá',
  },
  delete: {
    title: 'Xoá hàng loạt',
    confirm: 'Xoá',
    danger: true,
    consequence:
      'Những người này bị đăng xuất khỏi mọi thiết bị và không khôi phục lại được từ trang này. Mã định danh của họ có thể cấp cho tài khoản mới.',
    succeeded: 'Đã xoá',
  },
};

interface Outcome {
  error: string | null;
  /** The temporary password that was set; only for a reset that succeeded. */
  password?: string;
}

export function BulkDialog(props: {
  action: BulkAction;
  users: User[];
  /** Called after each run, so the list behind the dialog can reload. */
  onChanged: () => void;
  onClose: () => void;
}) {
  const { action, users } = props;
  const copy = COPY[action];
  const [phase, setPhase] = useState<'confirm' | 'running' | 'done'>('confirm');
  const [choice, setChoice] = useState<PasswordChoiceValue>({ mode: 'generate', manual: '' });
  const [companyCode, setCompanyCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [outcomes, setOutcomes] = useState<Map<string, Outcome>>(new Map());
  const [downloaded, setDownloaded] = useState(false);

  const failed = users.filter((user) => outcomes.get(user.id)?.error);
  const withPassword = users.filter((user) => outcomes.get(user.id)?.password);
  const succeededCount = users.length - failed.length;
  const unsavedPasswords = phase === 'done' && withPassword.length > 0 && !downloaded;

  // The temporary passwords exist only in this dialog.
  useEffect(() => {
    if (phase !== 'running' && !unsavedPasswords) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [phase, unsavedPasswords]);

  async function run(targets: User[]) {
    let shared: string | null = null;
    if (action === 'reset' && choice.mode === 'manual') {
      const resolved = resolvePassword(choice);
      if ('error' in resolved) return setFormError(resolved.error);
      shared = resolved.password;
    }
    const company = companyCode.trim().toUpperCase();
    if (action === 'company' && !COMPANY_CODE_PATTERN.test(company)) {
      return setFormError('Hãy chọn phạm vi công ty hợp lệ.');
    }
    setFormError(null);
    setPhase('running');
    setProgress({ done: 0, total: targets.length });

    const passwords = new Map<string, string>();
    const failures = await settlePooled(
      targets,
      CONCURRENCY,
      async (user) => {
        if (action === 'reset') {
          const password = shared ?? generateTempPassword();
          await resetPassword(user.id, password);
          passwords.set(user.id, password);
        } else if (action === 'company') {
          await updateUser(user.id, { company_code: company });
        } else if (action === 'delete') {
          await deleteUser(user.id);
        } else {
          await updateUser(user.id, { disabled: action === 'disable' });
        }
      },
      (done) => setProgress({ done, total: targets.length }),
    );

    setOutcomes((previous) => {
      const next = new Map(previous);
      targets.forEach((user, index) => {
        const failure = failures[index];
        next.set(user.id, {
          error: failure === undefined ? null : describeError(failure),
          password: passwords.get(user.id),
        });
      });
      return next;
    });
    setDownloaded(false);
    setPhase('done');
    props.onChanged();
  }

  function downloadPasswords() {
    downloadTextFile(
      `mat-khau-dat-lai-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv(
        ['identifier', 'name', 'temporary_password'],
        withPassword.map((user) => [user.identifier, user.name, outcomes.get(user.id)!.password!]),
        [1],
      ),
    );
    setDownloaded(true);
  }

  function close() {
    if (unsavedPasswords && !window.confirm('Bạn chưa tải file mật khẩu tạm. Vẫn đóng và bỏ các mật khẩu này?')) return;
    props.onClose();
  }

  let body: ReactNode;
  if (phase === 'confirm') {
    const names = users.slice(0, NAMES_SHOWN).map((user) => user.identifier);
    body = (
      <>
        <div className="modal-body">
          <p>
            {copy.confirm} <strong>{users.length} người dùng</strong>: <span className="mono">{names.join(', ')}</span>
            {users.length > names.length && <> và {users.length - names.length} người nữa</>}.
          </p>
          <p>{copy.consequence}</p>
          {action === 'reset' && (
            <>
              <PasswordChoice value={choice} onChange={setChoice} />
              <p className="muted">
                {choice.mode === 'generate'
                  ? 'Mỗi người nhận một mật khẩu tạm riêng. Xong bạn tải được file danh sách mật khẩu để phát.'
                  : 'Mọi người được chọn dùng chung mật khẩu tạm này cho tới khi họ tự đổi.'}
              </p>
            </>
          )}
          {action === 'company' && (
            <CompanyScope value={companyCode} onChange={setCompanyCode} />
          )}
          <ErrorNote message={formError} />
        </div>
        <footer className="modal-footer">
          <button type="button" className="button" onClick={close}>
            Huỷ
          </button>
          <button
            type="button"
            className={copy.danger ? 'button button-danger' : 'button button-primary'}
            onClick={() => void run(users)}
          >
            {copy.confirm} {users.length} người
          </button>
        </footer>
      </>
    );
  } else if (phase === 'running') {
    body = (
      <div className="modal-body">
        <label className="progress">
          <span>
            Đang xử lý: {progress.done}/{progress.total}
          </span>
          <progress value={progress.done} max={Math.max(progress.total, 1)} />
        </label>
        <p className="muted">Đừng đóng trang cho tới khi xong.</p>
      </div>
    );
  } else {
    body = (
      <>
        <div className="modal-body">
          <p className="badges">
            <Badge tone="good">
              {copy.succeeded}: {succeededCount}
            </Badge>
            {failed.length > 0 && <Badge tone="bad">Lỗi: {failed.length}</Badge>}
          </p>
          {withPassword.length > 0 && (
            <>
              <p className="note note-warn">
                Mật khẩu tạm của {withPassword.length} người chỉ xem và tải được ngay bây giờ: hệ thống không lưu mật khẩu.
                Hãy giữ file ở nơi an toàn và xoá sau khi đã phát mật khẩu.
              </p>
              <div className="row">
                <button type="button" className="button button-primary" onClick={downloadPasswords}>
                  Tải file mật khẩu tạm (.csv)
                </button>
                {downloaded && <span className="muted">Đã tải.</span>}
              </div>
            </>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã định danh</th>
                  <th>Họ tên</th>
                  {action === 'reset' && <th>Mật khẩu tạm</th>}
                  <th>Kết quả</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => {
                  const outcome = outcomes.get(user.id);
                  return (
                    <tr key={user.id} className={outcome?.error ? 'row-bad' : undefined}>
                      <td className="mono">{user.identifier}</td>
                      <td>{user.name}</td>
                      {action === 'reset' && <td className="mono">{outcome?.password ?? ''}</td>}
                      <td>
                        {outcome?.error ? (
                          <span className="text-bad">{outcome.error}</span>
                        ) : (
                          <Badge tone="good">{copy.succeeded}</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        <footer className="modal-footer">
          {failed.length > 0 && (
            <button type="button" className="button" onClick={() => void run(failed)}>
              Thử lại {failed.length} người bị lỗi
            </button>
          )}
          <button type="button" className="button button-primary" onClick={close}>
            Đóng
          </button>
        </footer>
      </>
    );
  }

  return (
    <Modal title={copy.title} onClose={close} busy={phase === 'running'} wide={phase === 'done'}>
      {body}
    </Modal>
  );
}
