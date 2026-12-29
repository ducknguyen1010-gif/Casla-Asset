import { AssignAssetsDialog } from './AssignAssets';
import { AccessDialog } from './AccessDialog';
import { PeoplePicker, PlantPicker } from '../components/ScopePicker';
import { type Group, type MasterPlant, getAccess, getMasterData, saveAccess, titleIds, titleScopes } from '../lib/api';
import { RowMenu } from '../components/RowMenu';
import { CompanyScope } from '../components/CompanyScope';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  ConfirmDialog,
  ErrorNote,
  Field,
  Modal,
  PasswordChoice,
  type PasswordChoiceValue,
  SecretPanel,
  resolvePassword,
} from '../components/ui';
import {
  ALL_COMPANIES,
  type Role,
  type SessionInfo,
  type User,
  type UserList,
  createUser,
  deleteUser,
  listSessions,
  listUsers,
  resetPassword,
  revokeSession,
  updateUser,
} from '../lib/api';
import { ROLE_LABEL, describeError, formatDateTime } from '../lib/messages';
import { type BulkAction, BulkDialog } from './BulkUsers';

const PAGE_SIZE = 50;
// The most GET /admin/users returns in one call.
const FETCH_ALL_PAGE = 200;

type Dialog =
  | { kind: 'access'; users: User[] }
  | { kind: 'create' }
  | { kind: 'assign'; user: User }
  | { kind: 'edit'; user: User }
  | { kind: 'reset'; user: User }
  | { kind: 'sessions'; user: User }
  | { kind: 'disable'; user: User }
  | { kind: 'delete'; user: User }
  | { kind: 'bulk'; action: BulkAction; users: User[] }
  | { kind: 'secret'; title: string; identifier: string; password: string; warning?: string };

export function UsersPage({ currentUser }: { currentUser: User }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [status, setStatus] = useState<'all' | 'active' | 'disabled' | 'deleted'>('all');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<UserList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const titleNames = useTitles();
  const [reloadKey, setReloadKey] = useState(0);

  // Kept across pages and filters, so a selection can be built up from several searches.
  const [selected, setSelected] = useState<Map<string, User>>(new Map());
  const [selectingAll, setSelectingAll] = useState(false);
  const selectAllBox = useRef<HTMLInputElement>(null);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);
  // Deleted users have no actions, and the admin's own account is changed one at a time:
  // a bulk reset or lock of it would end this very session halfway through.
  const selectable = useCallback((user: User) => !user.deleted && user.id !== currentUser.id, [currentUser.id]);
  const closeDialog = useCallback(() => setDialog(null), []);

  // Wait for a pause in typing before searching.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listUsers({ q: query, role, status, limit: PAGE_SIZE, offset: page * PAGE_SIZE })
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(null);
        // Refresh what the selection knows about the users on this page.
        setSelected((previous) => {
          if (previous.size === 0) return previous;
          const next = new Map(previous);
          for (const user of result.users) {
            if (!next.has(user.id)) continue;
            if (selectable(user)) next.set(user.id, user);
            else next.delete(user.id);
          }
          return next;
        });
      })
      .catch((failure) => !cancelled && setError(describeError(failure)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [query, role, status, page, reloadKey, selectable]);

  async function quickAction(action: () => Promise<unknown>) {
    try {
      await action();
      setError(null);
      reload();
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const pageUsers = useMemo(() => (data?.users ?? []).filter(selectable), [data, selectable]);
  const pageSelectedCount = pageUsers.filter((user) => selected.has(user.id)).length;
  const pageAllSelected = pageUsers.length > 0 && pageSelectedCount === pageUsers.length;
  const chosen = [...selected.values()];
  const chosenEnabled = chosen.filter((user) => !user.disabled);
  const chosenDisabled = chosen.filter((user) => user.disabled);

  useEffect(() => {
    if (selectAllBox.current) selectAllBox.current.indeterminate = pageSelectedCount > 0 && !pageAllSelected;
  }, [pageSelectedCount, pageAllSelected]);

  function toggle(users: User[], on: boolean) {
    setSelected((previous) => {
      const next = new Map(previous);
      for (const user of users) {
        if (on) next.set(user.id, user);
        else next.delete(user.id);
      }
      return next;
    });
  }

  async function selectAllMatching() {
    setSelectingAll(true);
    try {
      const all: User[] = [];
      for (let offset = 0; ; ) {
        const result = await listUsers({ q: query, role, status, limit: FETCH_ALL_PAGE, offset });
        all.push(...result.users);
        offset += result.users.length;
        if (result.users.length === 0 || offset >= result.total) break;
      }
      toggle(all.filter(selectable), true);
      setError(null);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setSelectingAll(false);
    }
  }

  return (
    <section>
      <div className="toolbar">
        <input
          className="input toolbar-search"
          type="search"
          placeholder="Tìm theo mã định danh hoặc họ tên"
          aria-label="Tìm người dùng"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          className="input"
          aria-label="Lọc theo vai trò"
          value={role}
          onChange={(event) => {
            setRole(event.target.value as Role | '');
            setPage(0);
          }}
        >
          <option value="">Mọi vai trò</option>
          <option value="user">Người dùng</option>
          <option value="admin">Quản trị</option>
        </select>
        <select
          className="input"
          aria-label="Lọc theo trạng thái"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as typeof status);
            setPage(0);
          }}
        >
          <option value="all">Chưa xoá</option>
          <option value="active">Đang hoạt động</option>
          <option value="disabled">Đã khoá</option>
          <option value="deleted">Đã xoá</option>
        </select>
        <span className="toolbar-spacer" />
        <button type="button" className="button button-primary" onClick={() => setDialog({ kind: 'create' })}>
          Thêm người dùng
        </button>
      </div>

      <ErrorNote message={error} />

      {selected.size > 0 && (
        <div className="bulk-bar" role="region" aria-label="Thao tác hàng loạt">
          <strong>Đã chọn {selected.size} người dùng</strong>
          {pageAllSelected && total > pageUsers.length && selected.size < total && (
            <button type="button" className="link" disabled={selectingAll} onClick={() => void selectAllMatching()}>
              {selectingAll ? 'Đang chọn…' : `Chọn cả ${total} người khớp bộ lọc`}
            </button>
          )}
          <button type="button" className="link" onClick={() => setSelected(new Map())}>
            Bỏ chọn
          </button>
          <span className="toolbar-spacer" />
          <button
            type="button"
            className="button button-small"
            onClick={() => setDialog({ kind: 'bulk', action: 'reset', users: chosen })}
          >
            Đặt lại mật khẩu
          </button>
          <button
            type="button"
            className="button button-small"
            onClick={() => setDialog({ kind: 'bulk', action: 'company', users: chosen })}
          >
            Đổi phạm vi công ty
          </button>
          <button className="button button-small" onClick={() => setDialog({ kind: 'access', users: chosen })}>
            Gán chức danh
          </button>
          <button
            type="button"
            className="button button-small"
            disabled={chosenEnabled.length === 0}
            onClick={() => setDialog({ kind: 'bulk', action: 'disable', users: chosenEnabled })}
          >
            Khoá{chosenEnabled.length > 0 && chosenEnabled.length < chosen.length ? ` (${chosenEnabled.length})` : ''}
          </button>
          <button
            type="button"
            className="button button-small"
            disabled={chosenDisabled.length === 0}
            onClick={() => setDialog({ kind: 'bulk', action: 'enable', users: chosenDisabled })}
          >
            Mở khoá{chosenDisabled.length > 0 && chosenDisabled.length < chosen.length ? ` (${chosenDisabled.length})` : ''}
          </button>
          <button
            type="button"
            className="button button-small button-danger-quiet"
            onClick={() => setDialog({ kind: 'bulk', action: 'delete', users: chosen })}
          >
            Xoá
          </button>
        </div>
      )}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="select">
                <input
                  ref={selectAllBox}
                  type="checkbox"
                  aria-label="Chọn mọi người dùng trên trang này"
                  checked={pageAllSelected}
                  disabled={pageUsers.length === 0}
                  onChange={(event) => toggle(pageUsers, event.target.checked)}
                />
              </th>
              <th>Mã định danh</th>
              <th>Họ tên / Chức danh</th>
              <th>Phạm vi kiểm kê</th>
              <th>Vai trò</th>
              <th>Trạng thái</th>
              <th className="num">Thiết bị</th>
              <th>Ngày tạo</th>
              <th aria-label="Thao tác" />
            </tr>
          </thead>
          <tbody>
            {data?.users.map((user) => (
              <tr key={user.id} className={user.disabled ? 'row-dim' : undefined}>
                <td className="select">
                  {selectable(user) && (
                    <input
                      type="checkbox"
                      aria-label={`Chọn ${user.identifier}`}
                      checked={selected.has(user.id)}
                      onChange={(event) => toggle([user], event.target.checked)}
                    />
                  )}
                </td>
                <td className="mono">
                  {user.identifier}
                  {user.id === currentUser.id && <span className="muted"> (bạn)</span>}
                </td>
                <td>{user.name}
                  {user.access && !user.deleted && <div><button className="button button-small"
                    aria-label={'Phân quyền ' + user.identifier}
                    onClick={() => setDialog({ kind: 'access', users: [user] })}>
                    {titleNames[user.access.group] ?? user.access.group}{Object.keys(user.access.overrides).length > 0 && ' · riêng'}
                  </button></div>}
                </td>
                <td className="mono" title={user.company_code === ALL_COMPANIES ? 'Mọi công ty' : undefined}>
                  {user.company_code === ALL_COMPANIES ? 'Tất cả công ty' : user.company_code}
                  {user.access?.plants && <div className="muted">{user.access.plants.map(p => p.split(':')[1]).join(', ') || 'Không có nhà máy'}</div>}
                  {Boolean(user.access?.people?.length) && !user.access!.rights?.includes('view_all') &&
                    <div className="muted">{user.access!.people!.length} nhân viên</div>}
                </td>
                <td className="nowrap"><Badge tone={user.role === 'admin' ? 'accent' : 'neutral'}>{ROLE_LABEL[user.role]}</Badge></td>
                <td>
                  <StatusBadges user={user} />
                </td>
                <td className="num">{user.active_sessions ?? 0}</td>
                <td className="nowrap">{formatDateTime(user.created_at)}</td>
                <td className="actions">
                  {!user.deleted && (
                    <>
                      <button type="button" className="button button-small" onClick={() => setDialog({ kind: 'edit', user })}>
                        Sửa tài khoản
                      </button>
                      {!user.disabled && <button type="button" className="button button-small" onClick={() => setDialog({ kind: 'assign', user })}>
                        Giao tài sản
                      </button>}
                      <RowMenu label={`Thao tác khác với ${user.identifier}`}>
                      <button type="button" className="button button-small" onClick={() => setDialog({ kind: 'reset', user })}>
                        Đặt lại mật khẩu
                      </button>
                      <button type="button" className="button button-small" onClick={() => setDialog({ kind: 'sessions', user })}>
                        Thiết bị
                      </button>
                      {user.locked && (
                        <button
                          type="button"
                          className="button button-small"
                          onClick={() => quickAction(() => updateUser(user.id, { unlock: true }))}
                        >
                          Gỡ tạm khoá
                        </button>
                      )}
                      {user.disabled ? (
                        <button
                          type="button"
                          className="button button-small"
                          onClick={() => quickAction(() => updateUser(user.id, { disabled: false }))}
                        >
                          Mở khoá
                        </button>
                      ) : (
                        <button type="button" className="button button-small" onClick={() => setDialog({ kind: 'disable', user })}>
                          Khoá
                        </button>
                      )}
                      <button
                        type="button"
                        className="button button-small button-danger-quiet"
                        onClick={() => setDialog({ kind: 'delete', user })}
                      >
                        Xoá
                      </button>
                      </RowMenu>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && data.users.length === 0 && !loading && (
          <p className="empty">
            {query || role || status !== 'all' ? 'Không có người dùng nào khớp bộ lọc.' : 'Chưa có người dùng nào.'}
          </p>
        )}
        {!data && loading && <p className="empty">Đang tải…</p>}
      </div>

      <div className="pager">
        <span className="muted">
          {total} người dùng{loading && data ? ' · đang tải…' : ''}
        </span>
        <span className="toolbar-spacer" />
        <button type="button" className="button button-small" disabled={page === 0} onClick={() => setPage(page - 1)}>
          Trang trước
        </button>
        <span className="muted">
          Trang {page + 1}/{pageCount}
        </span>
        <button type="button" className="button button-small" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>
          Trang sau
        </button>
      </div>

      {dialog?.kind === 'access' && <AccessDialog users={dialog.users} onClose={closeDialog}
        onSaved={() => { setSelected(new Map()); closeDialog(); reload(); }} />}
      {dialog?.kind === 'assign' && <AssignAssetsDialog user={dialog.user} onClose={closeDialog} />}
      {dialog?.kind === 'create' && (
        <CreateUserDialog
          onClose={closeDialog}
          onCreated={(identifier, password, warning) => {
            reload();
            setDialog({ kind: 'secret', title: 'Đã tạo người dùng', identifier, password, warning });
          }}
        />
      )}
      {dialog?.kind === 'edit' && (
        <EditUserDialog
          user={dialog.user}
          onClose={closeDialog}
          onSaved={() => {
            reload();
            closeDialog();
          }}
        />
      )}
      {dialog?.kind === 'reset' && (
        <ResetPasswordDialog
          user={dialog.user}
          onClose={closeDialog}
          onReset={(password) => {
            reload();
            setDialog({ kind: 'secret', title: 'Đã đặt lại mật khẩu', identifier: dialog.user.identifier, password });
          }}
        />
      )}
      {dialog?.kind === 'sessions' && <SessionsDialog user={dialog.user} onClose={closeDialog} onChanged={reload} />}
      {dialog?.kind === 'disable' && (
        <ConfirmDialog
          title="Khoá người dùng"
          message={
            <>
              Khoá <strong>{dialog.user.identifier}</strong> ({dialog.user.name})? Mọi thiết bị của người này sẽ bị đăng
              xuất và họ không đăng nhập lại được cho tới khi bạn mở khoá.
            </>
          }
          confirmLabel="Khoá"
          danger
          onClose={closeDialog}
          onConfirm={async () => {
            try {
              await updateUser(dialog.user.id, { disabled: true });
            } catch (failure) {
              throw new Error(describeError(failure));
            }
            reload();
            closeDialog();
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title="Xoá người dùng"
          message={
            <>
              Xoá <strong>{dialog.user.identifier}</strong> ({dialog.user.name})? Người này bị đăng xuất khỏi mọi thiết bị
              và không khôi phục lại được từ trang này. Dữ liệu họ đã tạo vẫn được giữ, và mã định danh có thể cấp cho
              tài khoản mới.
            </>
          }
          confirmLabel="Xoá"
          danger
          onClose={closeDialog}
          onConfirm={async () => {
            try {
              await deleteUser(dialog.user.id);
            } catch (failure) {
              throw new Error(describeError(failure));
            }
            reload();
            closeDialog();
          }}
        />
      )}
      {dialog?.kind === 'bulk' && (
        <BulkDialog
          action={dialog.action}
          users={dialog.users}
          onChanged={reload}
          onClose={() => {
            // Deleted users cannot be acted on again; any other selection stays for a next step.
            if (dialog.action === 'delete') setSelected(new Map());
            closeDialog();
          }}
        />
      )}
      {dialog?.kind === 'secret' && (
        <Modal title={dialog.title} onClose={closeDialog}>
          <div className="modal-body">
            <ErrorNote message={dialog.warning ?? null} />
            <SecretPanel identifier={dialog.identifier} password={dialog.password} />
          </div>
          <footer className="modal-footer">
            <button type="button" className="button button-primary" onClick={closeDialog}>
              Đã lưu, đóng
            </button>
          </footer>
        </Modal>
      )}
    </section>
  );
}

function StatusBadges({ user }: { user: User }) {
  if (user.deleted) return <Badge tone="neutral">Đã xoá</Badge>;
  return (
    <span className="badges">
      {user.disabled ? <Badge tone="bad">Đã khoá</Badge> : <Badge tone="good">Hoạt động</Badge>}
      {user.locked && <Badge tone="warn">Tạm khoá do sai mật khẩu</Badge>}
      {user.must_change_password && <Badge tone="accent">Mật khẩu tạm</Badge>}
    </span>
  );
}

function RoleChoice({ role, onChange }: { role: Role; onChange: (role: Role) => void }) {
  return (
    <fieldset className="choice role-choice">
      <legend>Vai trò và quyền truy cập</legend>
      <label>
        <input type="radio" name="role" checked={role === 'user'} onChange={() => onChange('user')} />
        <span><strong>Người dùng</strong><br />Dùng Portal và app theo chức danh, quyền riêng và phạm vi được gán.</span>
      </label>
      <label>
        <input type="radio" name="role" checked={role === 'admin'} onChange={() => onChange('admin')} />
        <span><strong>Quản trị</strong><br />Có thêm quyền quản lý người dùng, danh mục, sổ DataKK, khôi phục và xem nhật ký.</span>
      </label>
      {role === 'admin' && <div className="note note-warn" role="status">
        Quyền quản trị áp dụng cho toàn hệ thống, kể cả khi chỉ chọn một công ty bên dưới.
      </div>}
    </fieldset>
  );
}

function useTitles() {
  const [names, setNames] = useState<Record<Group, string>>({});
  // On failure the ids are shown; the access dialog reports the error.
  useEffect(() => { void getAccess().then(data => setNames(data.names)).catch(() => {}); }, []);
  return names;
}

/** Title and scope, shared by the create and edit dialogs. */
function useAccessFields(role: Role, user?: User) {
  const [group, setGroup] = useState<Group>(user?.access?.group ?? 'staff');
  const [companyCode, setCompanyCode] = useState(user?.company_code ?? '');
  const [master, setMaster] = useState<MasterPlant[]>([]);
  // null: every plant of the company, also those added later.
  const [plants, setPlants] = useState<string[] | null>(user?.access?.plants ?? null);
  const [people, setPeople] = useState<string[]>(user?.access?.people ?? []);
  const [error, setError] = useState<string | null>(null);
  const names = useTitles();
  useEffect(() => { void getMasterData().then(data => setMaster(data.plants ?? [])).catch(e => setError(describeError(e))); }, []);

  const titled = role === 'user';
  const director = titled && group === 'director';
  const company = director ? ALL_COMPANIES : companyCode.trim().toUpperCase();
  const byPlant = titled && group !== 'staff' && group !== 'lead' && group !== 'legacy';
  const choices = master.filter(p => company === ALL_COMPANIES || p.company_code === company);
  const ids = choices.map(p => p.company_code + ':' + p.plant);
  const whole = plants === null && user?.access?.group === group && user.company_code === company;

  function pick(change: () => void) {
    change();
    setPlants(null);
    setPeople([]);
  }

  return {
    group, names, company, people, plants: byPlant && !whole ? plants ?? [] : plants,
    problem: () => byPlant && !whole && !plants?.length ? director ? 'Chọn ít nhất một công ty phụ trách.' : 'Chọn ít nhất một nhà máy phụ trách.'
      : titled && group === 'lead' && !people.length ? 'Chọn ít nhất một nhân viên phụ trách.' : null,
    fields: <>
      <ErrorNote message={error} />
      {titled ? <fieldset className="choice role-choice">
        <legend>Chức danh</legend>
        {group === 'legacy' && <div className="note note-warn">Tài khoản cũ, chưa gán chức danh. Chọn một chức danh để áp dụng đúng quyền.</div>}
        {titleIds(names).filter(key => key !== 'legacy').map(key => <label key={key}>
          <input type="radio" name="group" value={key} checked={group === key} onChange={() => pick(() => setGroup(key))} />
          <span><strong>{names[key]}</strong><br />{titleScopes[key] ?? 'Phụ trách các nhà máy được chọn.'}</span>
        </label>)}
      </fieldset> : <div className="note">Quản trị có toàn quyền nên không gán chức danh. Muốn giới hạn quyền, chọn vai trò <strong>Người dùng</strong>.</div>}
      {!director && <CompanyScope value={companyCode} onChange={code => pick(() => setCompanyCode(code))} />}
      {byPlant && company && <PlantPicker plants={choices} value={whole ? ids : plants ?? []} onChange={setPlants} />}
      {titled && group === 'lead' && company && <PeoplePicker company={company} self={user?.id} value={people} onChange={setPeople} />}
    </>,
  };
}

function CreateUserDialog(props: { onClose: () => void; onCreated: (identifier: string, password: string, warning?: string) => void }) {
  const [identifier, setIdentifier] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('user');
  const access = useAccessFields(role);
  const [choice, setChoice] = useState<PasswordChoiceValue>({ mode: 'generate', manual: '' });
  const [mustChange, setMustChange] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const resolved = resolvePassword(choice);
    if ('error' in resolved) return setError(resolved.error);
    const problem = access.problem();
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const user = await createUser({
        identifier: identifier.trim(),
        name: name.trim(),
        role,
        companyCode: access.company,
        password: resolved.password,
        mustChangePassword: mustChange,
      });
      let warning: string | undefined;
      if (role === 'user' && access.group && access.group !== 'staff') {
        try {
          const { revision } = await getAccess();
          await saveAccess({ revision, ids: [user.id], group: access.group, overrides: {}, plants: access.plants, people: access.people });
        } catch (failure) {
          warning = `Tài khoản đã tạo nhưng chưa gán được chức danh ${access.names[access.group] ?? access.group}, hiện là ${access.names.staff ?? 'Nhân viên'}. Bấm chức danh dưới họ tên để gán lại. ${describeError(failure)}`;
        }
      }
      props.onCreated(user.identifier, resolved.password, warning);
    } catch (failure) {
      setError(describeError(failure));
      setBusy(false);
    }
  }

  return (
    <Modal title="Thêm người dùng" onClose={props.onClose} busy={busy} wide>
      <form onSubmit={submit}>
        <div className="modal-body stack">
          <div className="form-pair">
          <Field label="Mã định danh" hint="Mã nhân viên hoặc số điện thoại. 3-64 ký tự: chữ không dấu, số và . _ @ + -">
            <input
              className="input"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              pattern="[A-Za-z0-9._@+\-]{3,64}"
              autoComplete="off"
              required
            />
          </Field>
          <Field label="Họ tên">
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required />
          </Field>
          </div>
          <RoleChoice role={role} onChange={setRole} />
          {access.fields}
          <PasswordChoice value={choice} onChange={setChoice} />
          <label className="check">
            <input type="checkbox" checked={mustChange} onChange={(event) => setMustChange(event.target.checked)} />
            Bắt đổi mật khẩu ở lần đăng nhập đầu
          </label>
          <ErrorNote message={error} />
        </div>
        <footer className="modal-footer">
          <button type="button" className="button" onClick={props.onClose} disabled={busy}>
            Huỷ
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? 'Đang tạo…' : 'Tạo người dùng'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function EditUserDialog(props: { user: User; onClose: () => void; onSaved: () => void }) {
  const { user } = props;
  const [identifier, setIdentifier] = useState(user.identifier);
  const [name, setName] = useState(user.name);
  const [role, setRole] = useState<Role>(user.role);
  const access = useAccessFields(role, user);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = access.problem();
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    let saved = false;
    try {
      await updateUser(user.id, {
        identifier: identifier.trim(),
        name: name.trim(),
        role,
        company_code: access.company,
      });
      saved = true;
      const before = user.access;
      const { group, plants, people } = access;
      if (role === 'user' && group && user.revision !== undefined && (group !== before?.group ||
        JSON.stringify([plants, people]) !== JSON.stringify([before.plants, before.people ?? []]))) {
        await saveAccess({ revision: user.revision, ids: [user.id], group, plants, people,
          overrides: group === before?.group ? before.overrides : {} });
      }
      props.onSaved();
    } catch (failure) {
      setError((saved ? 'Đã lưu thông tin tài khoản nhưng chưa lưu được chức danh, phạm vi. ' : '') + describeError(failure));
      setBusy(false);
    }
  }

  return (
    <Modal title="Sửa người dùng và phân quyền" onClose={props.onClose} busy={busy} wide>
      <form onSubmit={submit}>
        <div className="modal-body stack">
          <div className="form-pair">
          <Field label="Mã định danh" hint="Đổi mã định danh không ảnh hưởng tới mật khẩu.">
            <input
              className="input"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              pattern="[A-Za-z0-9._@+\-]{3,64}"
              autoComplete="off"
              required
            />
          </Field>
          <Field label="Họ tên">
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required />
          </Field>
          </div>
          <RoleChoice role={role} onChange={setRole} />
          {access.fields}
          {role === 'user' && Object.keys(user.access?.overrides ?? {}).length > 0 && access.group !== user.access?.group &&
            <div className="note note-warn">Đổi chức danh sẽ bỏ các quyền riêng đã đặt cho người này.</div>}
          <ErrorNote message={error} />
        </div>
        <footer className="modal-footer">
          <button type="button" className="button" onClick={props.onClose} disabled={busy}>
            Huỷ
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? 'Đang lưu…' : 'Lưu'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function ResetPasswordDialog(props: { user: User; onClose: () => void; onReset: (password: string) => void }) {
  const [choice, setChoice] = useState<PasswordChoiceValue>({ mode: 'generate', manual: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const resolved = resolvePassword(choice);
    if ('error' in resolved) return setError(resolved.error);
    setBusy(true);
    setError(null);
    try {
      await resetPassword(props.user.id, resolved.password);
      props.onReset(resolved.password);
    } catch (failure) {
      setError(describeError(failure));
      setBusy(false);
    }
  }

  return (
    <Modal title="Đặt lại mật khẩu" onClose={props.onClose} busy={busy}>
      <form onSubmit={submit}>
        <div className="modal-body stack">
          <p>
            Đặt mật khẩu tạm cho <strong>{props.user.identifier}</strong> ({props.user.name}). Mọi thiết bị của người này
            sẽ bị đăng xuất, và họ phải đổi mật khẩu ngay sau khi đăng nhập lại.
          </p>
          <PasswordChoice value={choice} onChange={setChoice} />
          <ErrorNote message={error} />
        </div>
        <footer className="modal-footer">
          <button type="button" className="button" onClick={props.onClose} disabled={busy}>
            Huỷ
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? 'Đang đặt lại…' : 'Đặt lại mật khẩu'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function SessionsDialog(props: { user: User; onClose: () => void; onChanged: () => void }) {
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);

  const load = useCallback(() => {
    listSessions(props.user.id)
      .then((result) => {
        setSessions(result);
        setError(null);
      })
      .catch((failure) => setError(describeError(failure)));
  }, [props.user.id]);

  useEffect(load, [load]);

  async function revoke(session: SessionInfo) {
    setRevoking(session.id);
    try {
      await revokeSession(session.id);
      props.onChanged();
      load();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setRevoking(null);
    }
  }

  return (
    <Modal title={`Thiết bị của ${props.user.identifier}`} onClose={props.onClose} wide>
      <div className="modal-body">
        <ErrorNote message={error} />
        {!sessions && !error && <p className="empty">Đang tải…</p>}
        {sessions?.length === 0 && <p className="empty">Người này không đăng nhập trên thiết bị nào.</p>}
        {sessions && sessions.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Thiết bị</th>
                <th>Loại</th>
                <th>Đăng nhập lúc</th>
                <th>Dùng lần cuối</th>
                <th>Dòng chờ đồng bộ</th>
                <th aria-label="Thao tác" />
              </tr>
            </thead>
            <tbody>
              {sessions.map((session) => (
                <tr key={session.id}>
                  <td>
                    {session.device_name}
                    {session.current && <span className="muted"> (phiên này)</span>}
                  </td>
                  <td>{session.client_type === 'mobile' ? 'App mobile' : session.client_type === 'web' ? 'App trên trình duyệt' : 'Web quản trị'}</td>
                  <td className="nowrap">{formatDateTime(session.created_at)}</td>
                  <td className="nowrap">{formatDateTime(session.last_seen_at)}</td>
                  <td>{session.pending_rows ?? '—'}</td>
                  <td className="actions">
                    <button
                      type="button"
                      className="button button-small button-danger-quiet"
                      disabled={revoking !== null}
                      onClick={() => revoke(session)}
                    >
                      {revoking === session.id ? 'Đang thu hồi…' : 'Thu hồi'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted">
          Thiết bị bị thu hồi sẽ mất quyền truy cập muộn nhất sau 15 phút, khi access token hiện tại của nó hết hạn.
        </p>
      </div>
      <footer className="modal-footer">
        <button type="button" className="button" onClick={props.onClose}>
          Đóng
        </button>
      </footer>
    </Modal>
  );
}
