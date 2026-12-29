import { useEffect, useState } from 'react';
import { ErrorNote } from '../components/ui';
import { actions, getAccess, saveAccess, titleIds, titleScopes, type Right } from '../lib/api';
import { describeError } from '../lib/messages';

const rights = Object.keys(actions) as Right[];
// Accounts without an assignment fall back to these two; the server refuses to remove them.
const FIXED = ['staff', 'legacy'];
type Data = Awaited<ReturnType<typeof getAccess>>;

export function TitlesPage() {
  const [data, setData] = useState<Data>();
  const [selected, setSelected] = useState('staff');
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      const next = await getAccess();
      setData(next);
      setDirty(false);
      setSelected(id => next.names[id] === undefined ? 'staff' : id);
    } catch (e) { setError(describeError(e)); }
  }
  useEffect(() => { void load(); }, []);

  if (!data) return <section className="stack"><ErrorNote message={error} />{!error && <span role="status">Đang tải chức danh…</span>}</section>;

  const ids = titleIds(data.names);
  const base = data.groups[selected] ?? [];
  const name = data.names[selected] ?? '';
  const labels = ids.map(id => data.names[id]!.trim().toLocaleLowerCase('vi'));
  const invalid = labels.includes('') ? 'Tên chức danh không được để trống.'
    : new Set(labels).size !== labels.length ? 'Có hai chức danh trùng tên.' : null;

  function change(next: Partial<Data>) {
    setData({ ...data!, ...next });
    setDirty(true);
    setSaved(false);
  }
  function add() {
    const id = 't' + Date.now().toString(36);
    let title = 'Chức danh mới';
    for (let i = 2; labels.includes(title.toLocaleLowerCase('vi')); i++) title = 'Chức danh mới ' + i;
    change({ groups: { ...data!.groups, [id]: ['view'] }, names: { ...data!.names, [id]: title } });
    setSelected(id);
  }
  function remove() {
    const { [selected]: _g, ...groups } = data!.groups;
    const { [selected]: _n, ...names } = data!.names;
    change({ groups, names });
    setSelected('staff');
  }
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await saveAccess(data!);
      await load();
      setSaved(true);
    } catch (e) { setError(describeError(e)); }
    setBusy(false);
  }

  return <section className="stack">
    {saved && <p className="note note-good" role="status">Đã lưu chức danh.</p>}
    <ErrorNote message={error ?? invalid} />
    <div className="panel panel-flush">
      <div className="titles">
        <nav className="titles-list" aria-label="Danh sách chức danh">
          {ids.map(id => <button key={id} type="button" aria-current={id === selected || undefined} onClick={() => setSelected(id)}>
            <span>{data.names[id] || '(chưa đặt tên)'}</span><small>{data.groups[id]!.length} quyền</small>
          </button>)}
          <button type="button" className="button" disabled={busy || ids.length >= 50} onClick={add}>+ Thêm chức danh</button>
        </nav>
        <div className="titles-detail stack">
          <label>Tên chức danh
            <input className="input" value={name} maxLength={60}
              onChange={e => change({ names: { ...data.names, [selected]: e.target.value } })} />
          </label>
          <p className="muted">{selected === 'legacy' ? 'Áp dụng cho tài khoản cũ chưa gán chức danh.'
            : titleScopes[selected] ?? 'Phụ trách các nhà máy được chọn cho từng người.'}</p>
          <fieldset className="titles-rights">
            <legend>Quyền</legend>
            {rights.map(key => <label key={key}>
              <input type="checkbox" disabled={key !== 'view' && !base.includes('view')}
                checked={base.includes(key) && (key === 'view' || base.includes('view'))}
                onChange={() => change({ groups: { ...data.groups,
                  [selected]: base.includes(key) ? base.filter(r => r !== key) : [...base, key] } })} />
              {actions[key]}
            </label>)}
          </fieldset>
          {FIXED.includes(selected)
            ? <small className="muted">Chức danh mặc định của hệ thống, đổi tên được nhưng không xóa được.</small>
            : <button type="button" className="button titles-remove" disabled={busy} onClick={remove}>Xóa chức danh này</button>}
        </div>
      </div>
      <footer className="modal-footer">
        <span className="muted">{dirty ? 'Có thay đổi chưa lưu.' : 'Thay đổi áp dụng cho mọi người mang chức danh, trừ quyền đặt riêng.'}</span>
        {dirty && <button type="button" className="button" disabled={busy} onClick={() => void load()}>Hoàn tác</button>}
        <button type="button" className="button button-primary" disabled={busy || !dirty || !!invalid} onClick={() => void save()}>
          {busy ? 'Đang lưu…' : 'Lưu thay đổi'}
        </button>
      </footer>
    </div>
  </section>;
}
