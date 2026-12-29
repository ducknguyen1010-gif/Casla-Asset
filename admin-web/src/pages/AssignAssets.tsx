import { useCallback, useEffect, useState } from 'react';
import { ErrorNote, Field, Modal } from '../components/ui';
import { type InventoryBookSummary, type User, getBookAssets, getMasterData, listAllUsers, listBooks, transferAssets } from '../lib/api';
import { type AssignRow, assignRows, byNewest, personCode, plain, reaches } from '../lib/assign';
import { describeError } from '../lib/messages';

const SHOWN = 100;
// The server's limit for one transfer.
const MAX = 200;
const formatPeriod = (period: string) => `${period.slice(0, 2)}/20${period.slice(2)}`;

export function AssignAssetsPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void listAllUsers().then(all => setUsers(all.filter(u => !u.disabled))).catch(e => setError(describeError(e)));
  }, []);
  const user = users.find(u => u.identifier.toLowerCase() === personCode(text));
  const matches = users.filter(u => plain(`${u.identifier} - ${u.name}`).includes(plain(text.trim())));
  return <section className="stack">
    <ErrorNote message={error} />
    <div className="panel stack">
      <Field label="Nhân viên nhận tài sản" hint={user ? undefined : 'Nhập mã hoặc họ tên rồi chọn trong danh sách.'}>
        <input className="input" type="search" value={text} autoComplete="off" onChange={e => setText(e.target.value)} />
      </Field>
      {!user && text.trim() && <div className="pick-list" role="group" aria-label="Nhân viên phù hợp">
        {matches.slice(0, SHOWN).map(u => <button key={u.id} type="button" onClick={() => setText(`${u.identifier} - ${u.name}`)}>
          <span className="mono">{u.identifier}</span>{u.name}
        </button>)}
        {!matches.length && <p className="muted" role="status">Không có nhân viên phù hợp.</p>}
        {matches.length > SHOWN && <p className="muted">Còn {matches.length - SHOWN} người. Gõ thêm để thu hẹp.</p>}
      </div>}
      {user && <AssignAssets key={user.id} user={user} />}
    </div>
  </section>;
}

export function AssignAssetsDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return <Modal wide title={`Giao tài sản cho ${user.identifier} · ${user.name}`} onClose={onClose} busy={busy}>
    <div className="modal-body"><AssignAssets user={user} onBusy={setBusy} /></div>
  </Modal>;
}

function AssignAssets({ user, onBusy }: { user: User; onBusy?: (busy: boolean) => void }) {
  const [books, setBooks] = useState<InventoryBookSummary[]>();
  const [chosen, setChosen] = useState('');
  const [book, setBook] = useState<{ version: number; rows: AssignRow[] }>();
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [asHolder, setAsHolder] = useState(true);
  const [asUser, setAsUser] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    void Promise.all([listBooks(), getMasterData()]).then(([{ books }, master]) => {
      const open = new Set((master.plants ?? []).filter(p => reaches(user, p)).map(p => p.plant));
      const list = books.filter(b => open.has(b.plant)).sort(byNewest);
      setBooks(list);
      setChosen(list[0] ? `${list[0].plant}/${list[0].period}` : '');
    }).catch(e => setError(describeError(e)));
  }, [user]);

  const load = useCallback(async () => {
    setBook(undefined);
    setPicked([]);
    if (!chosen) return;
    try {
      const data = await getBookAssets(chosen);
      setBook({ version: data.version ?? 0, rows: assignRows(data.values) });
    } catch (e) { setError(describeError(e)); }
  }, [chosen]);
  useEffect(() => { void load(); }, [load]);

  const me = user.identifier.toLowerCase();
  const mine = (row: AssignRow) => personCode(row.holder) === me || personCode(row.usedBy) === me;
  const term = plain(query.trim());
  const rows = book?.rows.filter(row => (filter === 'all' || (filter === 'free' ? !row.holder : mine(row))) &&
    plain([row.assetCode, row.name, row.document, row.department, row.holder, row.usedBy].join(' ')).includes(term)) ?? [];
  const visible = rows.slice(0, SHOWN);
  const all = visible.length > 0 && visible.every(row => picked.includes(row.key));

  async function save() {
    if (!book || busy) return;
    setBusy(true); onBusy?.(true); setError(null); setNotice('');
    try {
      const { moved } = await transferAssets(chosen, { version: book.version,
        assets: book.rows.filter(row => picked.includes(row.key)).map(({ document, assetCode }) => ({ document, assetCode })),
        ...(asHolder && { holder: user.identifier }), ...(asUser && { usedBy: user.identifier }) });
      setNotice(`Đã giao ${moved} tài sản cho ${user.identifier}.`);
      await load();
    } catch (e) { setError(describeError(e)); }
    setBusy(false); onBusy?.(false);
  }

  return <div className="stack">
    <ErrorNote message={error} />
    {notice && <p className="note note-good" role="status">{notice}</p>}
    {books && !books.length && <p className="note note-warn">Chưa có sổ DataKK nào trong phạm vi của người này.</p>}
    <div className="toolbar">
      <select className="input" aria-label="Sổ nhà máy và kỳ" value={chosen} disabled={busy} onChange={e => { setNotice(''); setError(null); setChosen(e.target.value); }}>
        {books?.map(b => <option key={b.plant + b.period} value={`${b.plant}/${b.period}`}>{b.plant} · Kỳ {formatPeriod(b.period)}</option>)}
      </select>
      <select className="input" aria-label="Lọc tài sản" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">Mọi tài sản</option>
        <option value="free">Chưa có người quản lý</option>
        <option value="mine">Đang thuộc {user.identifier}</option>
      </select>
      <input className="input toolbar-search" type="search" aria-label="Tìm tài sản" placeholder="Mã, tên, bộ phận, người đang giữ"
        value={query} onChange={e => setQuery(e.target.value)} />
      <span className="muted">{rows.length} tài sản</span>
    </div>
    <div className="table-wrap assign-table">
      <table className="table">
        <thead><tr>
          <th className="select"><input type="checkbox" aria-label="Chọn các tài sản đang hiện" checked={all} disabled={!visible.length}
            onChange={() => { const keys = visible.map(r => r.key); setPicked([...picked.filter(k => !keys.includes(k)), ...(all ? [] : keys)]); }} /></th>
          <th>Tài sản</th><th>Bộ phận</th><th>Người quản lý</th><th>Người sử dụng</th>
        </tr></thead>
        <tbody>{visible.map(row => <tr key={row.key}>
          <td className="select"><input type="checkbox" aria-label={`Chọn ${row.assetCode}`} checked={picked.includes(row.key)}
            onChange={() => setPicked(picked.includes(row.key) ? picked.filter(k => k !== row.key) : [...picked, row.key])} /></td>
          <td>{row.name}<div className="muted mono">{row.assetCode} · {row.document}</div></td>
          <td>{row.department}</td>
          <td>{row.holder || <span className="muted">Chưa giao</span>}</td>
          <td>{row.usedBy || <span className="muted">Chưa ghi</span>}</td>
        </tr>)}</tbody>
      </table>
      {!rows.length && <p className="empty">{!error && (!books || (chosen && !book)) ? 'Đang tải…' : 'Không có tài sản phù hợp.'}</p>}
    </div>
    {rows.length > SHOWN && <p className="muted">Đang hiện {SHOWN} tài sản đầu. Dùng ô tìm để thu hẹp.</p>}
    <div className="toolbar">
      <strong>Giao làm:</strong>
      <label className="check"><input type="checkbox" checked={asHolder} onChange={e => setAsHolder(e.target.checked)} /> Người quản lý</label>
      <label className="check"><input type="checkbox" checked={asUser} onChange={e => setAsUser(e.target.checked)} /> Người sử dụng</label>
      <span className="toolbar-spacer" />
      {picked.length > MAX && <span className="text-bad">Mỗi lần tối đa {MAX} tài sản.</span>}
      <button type="button" className="button button-primary" disabled={busy || !picked.length || picked.length > MAX || (!asHolder && !asUser)}
        onClick={() => void save()}>{busy ? 'Đang giao…' : `Giao ${picked.length} tài sản`}</button>
    </div>
  </div>;
}
