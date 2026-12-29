import { Transactions } from '../components/Transactions';
import { useEffect, useState } from 'react';
import { ErrorNote } from '../components/ui';
import { actions, titles, type Assignment, type Matrix, type Right, type AuditEntry, listAudit } from '../lib/api';
import { ACTION_LABEL, ROLE_LABEL, describeError, formatDateTime } from '../lib/messages';

const FIELD_LABEL: Record<string, string> = {
  name: 'họ tên',
  identifier: 'mã định danh',
  role: 'vai trò',
  company_code: 'company code',
  disabled: 'khoá',
  unlocked: 'gỡ tạm khoá',
  device_name: 'thiết bị',
  client_type: 'từ',
  ip: 'IP',
  reason: 'lý do',
  locked: 'tài khoản bị khoá tạm',
  created: 'tạo mới',
  updated: 'cập nhật',
  exists: 'đã có',
  unchanged: 'không đổi',
  rejected: 'từ chối',
  update_existing: 'cập nhật người đã có',
  account: 'tài khoản Microsoft',
  plant: 'nhà máy',
  marked_by: 'người đánh dấu',
  marked_at: 'thời điểm đánh dấu',
  row_count: 'số dòng hiệu lực',
  previous_version: 'phiên bản trước',
  version: 'phiên bản sau',
  document: 'chứng từ',
  holder_before: 'người quản lý trước',
  holder: 'người quản lý',
  used_by_before: 'người sử dụng trước',
  used_by: 'người sử dụng',
  moves: 'bàn giao',
  moves_total: 'tổng số thay đổi người',
  before: 'trước',
  after: 'sau',
  period: 'kỳ',
  code: 'lỗi',
  status: 'HTTP',
  rows: 'số dòng',
  waiting: 'chờ gửi',
};

const VALUE_LABEL: Record<string, Record<string, string>> = {
  client_type: { mobile: 'app mobile', admin_web: 'web quản trị', web: 'app trên trình duyệt' },
  reason: { wrong_password: 'sai mật khẩu', admin_only: 'không phải quản trị viên' },
};

function formatValue(key: string, value: unknown): string {
  if (key === 'marked_at' && typeof value === 'number') return formatDateTime(value);
  const known = typeof value === 'string' ? VALUE_LABEL[key]?.[value] : undefined;
  if (known) return known;
  if (key === 'role' && (value === 'admin' || value === 'user')) return ROLE_LABEL[value];
  if (typeof value === 'boolean') return value ? 'có' : 'không';
  if ((key === 'before' || key === 'after') && Array.isArray(value)) {
    return `${value[5]} · ${value[7]} ${value[6]} · ${value[2]} (${value[3]}) · ${value[8]}`;
  }
  if (Array.isArray(value)) return value.join('; ');
  return String(value ?? '—');
}

/** Turn the entry's detail object into a short readable line. */
function describeDetail(entry: AuditEntry): string {
  const detail = entry.detail ?? {};
  if (entry.action === 'access.update' && detail.change) {
    const change = detail.change as Assignment | { groups: Matrix; names?: Record<string, string> };
    // Entries keep the names of their time; older ones only have the id.
    if ('groups' in change) return Object.entries(change.groups).map(([group, list]) =>
      (change.names?.[group] ?? titles[group] ?? group) + ' — ' + (list.includes('view') ? list.map(k => actions[k]).join(', ') : 'Không có quyền')
    ).join(' · ');
    const exceptions = Object.entries(change.overrides).map(([k, v]) => (v ? '+ ' : '− ') + actions[k as Right]);
    const plants = change.plants === undefined ? 'Giữ nguyên nhà máy' :
      change.plants === null ? 'Theo công ty' : change.plants.join(', ') || 'Không có nhà máy';
    const people = typeof detail.people === 'string' && detail.people && 'Nhân viên phụ trách: ' + detail.people;
    return [detail.title ?? titles[change.group] ?? change.group, ...exceptions, plants, people].filter(Boolean).join(' · ');
  }
  const { identifier: _identifier, has_trace: _hasTrace, changes, ...rest } = detail as Record<string, unknown> & {
    changes?: Record<string, unknown>;
  };
  const pairs = { ...rest, ...(changes ?? {}) };
  return Object.entries(pairs)
    .map(([key, value]) => `${FIELD_LABEL[key] ?? key}: ${formatValue(key, value)}`)
    .join(' · ');
}

export function AuditPage() {
  const [action, setAction] = useState('');
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listAudit({ action, search })
      .then((page) => {
        if (cancelled) return;
        setEntries(page.entries);
        setCursor(page.next_before);
        setError(null);
      })
      .catch((failure) => !cancelled && setError(describeError(failure)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [action, search]);

  async function loadMore() {
    if (cursor === null) return;
    setLoading(true);
    try {
      const page = await listAudit({ action, search, before: cursor });
      setEntries((current) => [...current, ...page.entries]);
      setCursor(page.next_before);
      setError(null);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoading(false);
    }
  }

  return (
    <section>
      <form className="toolbar" onSubmit={event => { event.preventDefault(); if (!loading) setSearch(input.trim()); }}>
        <select disabled={loading} className="input" aria-label="Lọc theo hành động" value={action} onChange={(event) => setAction(event.target.value)}>
          <option value="">Mọi hành động</option>
          <option value="auth.*">Mọi hoạt động đăng nhập</option>
          <option value="book.*">Mọi thay đổi DataKK</option>
          <option value="asset.*">Mọi thay đổi tài sản</option>
          <option value="inventory.*">Mọi giao dịch kiểm kê</option>
          {Object.entries(ACTION_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <input className="input" type="search" aria-label="Tìm nhật ký" maxLength={128}
          placeholder="Tài khoản, mã TS, giao dịch, máy, mã lỗi" value={input}
          onChange={event => setInput(event.target.value)} />
        <button className="button" disabled={loading}>Tìm</button>
        {search && <button className="button" type="button" disabled={loading}
          onClick={() => { setInput(''); setSearch(''); }}>Xóa lọc</button>}
      </form>
      <ErrorNote message={error} />
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Thời gian</th>
              <th>Người thực hiện</th>
              <th>Hành động</th>
              <th>Đối tượng</th>
              <th>Chi tiết</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td className="nowrap">{formatDateTime(entry.created_at)}</td>
                <td className="mono">{entry.actor_identifier ?? '—'}</td>
                <td>{ACTION_LABEL[entry.action] ?? entry.action}</td>
                <td className="mono">{typeof entry.detail?.identifier === 'string' ? entry.detail.identifier : entry.target_id ?? '—'}</td>
                <td>{describeDetail(entry)}<Transactions entry={entry} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {entries.length === 0 && !loading && <p className="empty">{cursor === null ? 'Chưa có hoạt động nào.' : 'Chưa thấy trong các hoạt động gần đây. Bấm Tải thêm để tìm cũ hơn.'}</p>}
        {entries.length === 0 && loading && <p className="empty">Đang tải…</p>}
      </div>
      {cursor !== null && (
        <div className="pager">
          <button type="button" className="button button-small" onClick={loadMore} disabled={loading}>
            {loading ? 'Đang tải…' : 'Tải thêm'}
          </button>
        </div>
      )}
    </section>
  );
}
