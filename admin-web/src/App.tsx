import { ArchivesPage } from './pages/Archives';
import { useCallback, useEffect, useState } from 'react';
import { Modal } from './components/ui';
import { API_BASE, ApiError, type User, hasStoredSession, logout, onSessionEnded, refreshSession } from './lib/api';
import { describeError } from './lib/messages';
import { AuditPage } from './pages/Audit';
import { ImportPage } from './pages/Import';
import { InventoryDataPage } from './pages/InventoryData';
import { ChangePasswordForm, LoginPage } from './pages/Login';
import { MasterDataPage } from './pages/MasterData';
import { ReleasesPage } from './pages/Releases';
import { SyncPage } from './pages/Sync';
import { UsersPage } from './pages/Users';

type Phase =
  | { kind: 'loading' }
  | { kind: 'unreachable'; message: string }
  | { kind: 'signedOut'; notice: string | null }
  | { kind: 'signedIn'; user: User };

type Tab = 'users' | 'import' | 'master' | 'data' | 'releases' | 'sync' | 'audit' | 'archives';

const TABS: { id: Tab; label: string }[] = [
  { id: 'users', label: 'Người dùng' },
  { id: 'import', label: 'Import' },
  { id: 'master', label: 'Danh mục' },
  { id: 'data', label: 'Dữ liệu & Xuất Excel' },
  { id: 'archives', label: 'Đã đánh dấu xóa' },
  { id: 'releases', label: 'Phiên bản app' },
  { id: 'sync', label: 'Đồng bộ' },
  { id: 'audit', label: 'Nhật ký' },
];

export default function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [tab, setTab] = useState<Tab>('users');
  const [usersVersion, setUsersVersion] = useState(0);
  const [changingPassword, setChangingPassword] = useState(false);

  const restore = useCallback(() => {
    if (!hasStoredSession()) return setPhase({ kind: 'signedOut', notice: null });
    setPhase({ kind: 'loading' });
    refreshSession()
      .then((user) => setPhase({ kind: 'signedIn', user }))
      .catch((failure) => {
        if (failure instanceof ApiError && failure.code === 'session_invalid') return;
        setPhase({ kind: 'unreachable', message: describeError(failure) });
      });
  }, []);

  useEffect(() => {
    const unsubscribe = onSessionEnded(() =>
      setPhase((current) =>
        current.kind === 'signedOut'
          ? current
          : { kind: 'signedOut', notice: current.kind === 'signedIn' ? 'Phiên đăng nhập đã kết thúc. Hãy đăng nhập lại.' : null },
      ),
    );
    restore();
    return unsubscribe;
  }, [restore]);

  if (phase.kind === 'loading') {
    return (
      <main className="center">
        <p className="muted">Đang tải…</p>
      </main>
    );
  }

  if (phase.kind === 'unreachable') {
    return (
      <main className="center">
        <div className="card stack">
          <h1>Quản trị tài khoản</h1>
          <p className="note note-error">{phase.message}</p>
          <button type="button" className="button button-primary" onClick={restore}>
            Thử lại
          </button>
        </div>
      </main>
    );
  }

  if (phase.kind === 'signedOut') {
    return <LoginPage notice={phase.notice} onSignedIn={(user) => setPhase({ kind: 'signedIn', user })} />;
  }

  const { user } = phase;

  if (user.must_change_password) {
    return (
      <main className="center">
        <div className="card">
          <h1>Đổi mật khẩu</h1>
          <ChangePasswordForm user={user} forced onDone={(updated) => setPhase({ kind: 'signedIn', user: updated })} />
          <button type="button" className="link" onClick={() => void logout()}>
            Đăng xuất
          </button>
        </div>
      </main>
    );
  }

  return (
    <>
      <header className="topbar">
        <strong className="brand">CASLA · Quản trị tài sản</strong>
        <nav className="tabs" aria-label="Mục quản trị">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === tab ? 'tab tab-active' : 'tab'}
              aria-current={item.id === tab ? 'page' : undefined}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
          <a className="tab" href={`${API_BASE}/portal/#labels`} target="_blank" rel="noopener noreferrer">
            In tem QR <span aria-label="mở trong tab mới">↗</span>
          </a>
        </nav>
        <span className="toolbar-spacer" />
        <span className="muted">
          {user.name} ({user.identifier})
        </span>
        <button type="button" className="button button-small" onClick={() => setChangingPassword(true)}>
          Đổi mật khẩu
        </button>
        <button type="button" className="button button-small" onClick={() => void logout()}>
          Đăng xuất
        </button>
      </header>

      <main className="content">
        {tab === 'users' && <UsersPage key={usersVersion} currentUser={user} />}
        <div hidden={tab !== 'import'}>
          <ImportPage onImported={() => setUsersVersion((version) => version + 1)} />
        </div>
        {tab === 'master' && <MasterDataPage />}
        {tab === 'data' && <InventoryDataPage />}
        {tab === 'releases' && <ReleasesPage />}
        {tab === 'sync' && <SyncPage />}
        {tab === 'archives' && <ArchivesPage />}
        {tab === 'audit' && <AuditPage />}
      </main>

      {changingPassword && (
        <Modal title="Đổi mật khẩu" onClose={() => setChangingPassword(false)}>
          <div className="modal-body">
            <ChangePasswordForm
              user={user}
              forced={false}
              onCancel={() => setChangingPassword(false)}
              onDone={(updated) => {
                setPhase({ kind: 'signedIn', user: updated });
                setChangingPassword(false);
              }}
            />
          </div>
        </Modal>
      )}
    </>
  );
}
