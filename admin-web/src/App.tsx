import { ArchivesPage } from './pages/Archives';
import { useCallback, useEffect, useState } from 'react';
import { Shell } from './components/Shell';
import { Modal } from './components/ui';
import { ApiError, type User, hasStoredSession, logout, onSessionEnded, refreshSession } from './lib/api';
import { describeError } from './lib/messages';
import { findPage } from './lib/nav';
import { AssignAssetsPage } from './pages/AssignAssets';
import { TitlesPage } from './pages/Titles';
import { AuditPage } from './pages/Audit';
import { ImportPage } from './pages/Import';
import { InventoryDataPage } from './pages/InventoryData';
import { ChangePasswordForm, LoginPage } from './pages/Login';
import { MasterDataPage } from './pages/MasterData';
import { ReportsPage } from './pages/Reports';
import { ReleasesPage } from './pages/Releases';
import { SyncPage } from './pages/Sync';
import { UsersPage } from './pages/Users';

type Phase =
  | { kind: 'loading' }
  | { kind: 'unreachable'; message: string }
  | { kind: 'signedOut'; notice: string | null }
  | { kind: 'signedIn'; user: User };

export default function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [current, setCurrent] = useState(() => findPage(location.hash));
  const [usersVersion, setUsersVersion] = useState(0);
  const [changingPassword, setChangingPassword] = useState(false);

  useEffect(() => {
    const follow = () => setCurrent(findPage(location.hash));
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);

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
  const page = current.page.id;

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
      <Shell user={user} current={current} onChangePassword={() => setChangingPassword(true)} onLogout={() => void logout()}>
        {page === 'users' && <UsersPage key={usersVersion} currentUser={user} />}
        {page === 'assign' && <AssignAssetsPage />}
        {page === 'access' && <TitlesPage />}
        {/* Kept while hidden: a running import and its new passwords must survive a look at another page. */}
        <div hidden={page !== 'users-import'}>
          <ImportPage onImported={() => setUsersVersion((version) => version + 1)} />
        </div>
        {(page === 'plants' || page === 'statuses' || page === 'departments' || page === 'master-import') && <MasterDataPage key={page} view={page} />}
        {(page === 'books' || page === 'book-upload') && <InventoryDataPage key={page} view={page} />}
        {page === 'archives' && <ArchivesPage />}
        {page === 'reports' && <ReportsPage />}
        {(page === 'devices' || page === 'failures') && <SyncPage key={page} view={page} />}
        {page === 'releases' && <ReleasesPage />}
        {page === 'audit' && <AuditPage />}
      </Shell>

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
