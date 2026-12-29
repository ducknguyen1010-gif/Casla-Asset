import { useEffect, useState } from 'react';
import { ErrorNote, Modal } from '../components/ui';
import { actions, titles, getAccess, saveAccess, getMasterData, type Group, type Right,
  type MasterPlant, type User, type Assignment } from '../lib/api';
import { describeError } from '../lib/messages';

const groups = Object.keys(titles) as Group[];
const rights = Object.keys(actions) as Right[];

function toggle<T>(list: T[], item: T) {
  return list.includes(item) ? list.filter(i => i !== item) : [...list, item];
}

export function AccessDialog({ users, onClose, onSaved }: {
  users: User[]; onClose: () => void; onSaved: () => void;
}) {
  const single = users.length === 1 ? users[0] : undefined;
  const matrix = !users.length;
  const [data, setData] = useState<Awaited<ReturnType<typeof getAccess>>>();
  const [plants, setPlants] = useState<MasterPlant[]>([]);
  const [group, setGroup] = useState<Group | ''>(single?.access?.group ?? '');
  const [overrides, setOverrides] = useState<Assignment['overrides']>(single?.access?.overrides ?? {});
  const [scope, setScope] = useState<Assignment['plants'] | undefined>(single?.access?.plants);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void Promise.all([getAccess(), matrix ? null : getMasterData()]).then(([result, master]) => {
      if (users.some(u => u.revision !== result.revision)) {
        setError('Danh sách đã cũ. Đóng cửa sổ và tải lại trang để lấy quyền mới nhất.');
        return;
      }
      setPlants((master?.plants ?? []).filter(p => users.every(u =>
        u.company_code === '*' || u.company_code === p.company_code)));
      setData(result);
    }).catch(e => setError(describeError(e)));
  }, [users, matrix]);

  async function save() {
    if (!data || busy || (!matrix && !group)) return;
    setBusy(true);
    try {
      if (group) await saveAccess({ revision: data.revision, ids: users.map(u => u.id), group, overrides, plants: scope });
      else await saveAccess(data);
      onSaved();
    } catch (e) { setError(describeError(e)); setBusy(false); }
  }

  const count = Object.keys(overrides).length;
  const stale = scope?.filter(id => !plants.some(p => p.company_code + ':' + p.plant === id)) ?? [];
  return <Modal wide title={matrix ? 'Ma trận chức danh' : single ? 'Phân quyền · ' + single.identifier :
    'Gán chức danh cho ' + users.length + ' người'} onClose={onClose} busy={busy}>
    <div className="modal-body stack">
      <ErrorNote message={error} />
      {!data && !error && <span role="status">Đang tải quyền…</span>}
      {data && <>
        {matrix ? <div className="note">Thay đổi áp dụng cho cả nhóm, trừ các quyền đặt riêng. Tài khoản mới mặc định thuộc nhóm Nhân viên. Tài khoản cũ chưa phân nhóm dùng cột Chưa gán.</div> :
          <>
            <label>Chức danh nghiệp vụ
              <select className="input" value={group} onChange={e => {
                setGroup(e.target.value as Group); setOverrides({});
              }}>
                <option disabled value="">Chọn chức danh</option>
                {groups.map(g => <option key={g} value={g}>{titles[g]}</option>)}
              </select>
            </label>
            {!single && <div className="note note-warn">Lưu sẽ thay thế chức danh và quyền riêng của {users.length} người. Phạm vi công ty giữ nguyên.</div>}
            {single && single.access && Object.keys(single.access.overrides).length > 0 && group !== single.access.group &&
              <div className="note note-warn">Đổi chức danh sẽ thay thế các quyền riêng đã lưu.</div>}
            {single?.role === 'admin' && <div className="note">Quản trị viên luôn xem và thao tác được trên toàn bộ tài sản, bảng bên dưới không giới hạn tài khoản này.</div>}
            {group === 'legacy' && <div className="note note-warn">Chưa gán dùng quyền chung của tài khoản cũ. Kiểm tra kỹ các ô bên dưới.</div>}
          </>}
        {(matrix || group) && <div className="table-wrap">
          <table className="table access-grid">
            <thead><tr><th>Chức năng</th>{matrix ? groups.map(g => <th key={g}>{titles[g]}</th>) :
              <><th>Theo nhóm</th><th>Thực tế</th></>}</tr></thead>
            <tbody>{rights.map(key => <tr key={key}><th scope="row">{actions[key]}</th>
              {(matrix ? groups : group ? [group] : []).map(g => {
                const base = data.groups[g];
                const inherited = base.includes(key);
                const enabled = inherited && (key === 'view' || base.includes('view'));
                if (!matrix) return <td key={g}>{enabled ? 'Có' : 'Không'}</td>;
                return <td key={g}><input type="checkbox" aria-label={titles[g] + ' · ' + actions[key]}
                  disabled={key !== 'view' && !base.includes('view')} checked={enabled}
                  onChange={() => setData({ ...data, groups: { ...data.groups, [g]: toggle(base, key) } })} /></td>;
              })}
              {!matrix && group && <td>
                <input type="checkbox" aria-label={actions[key]}
                  disabled={key !== 'view' && !(overrides.view ?? data.groups[group].includes('view'))}
                  checked={(key === 'view' || (overrides.view ?? data.groups[group].includes('view'))) &&
                    (overrides[key] ?? data.groups[group].includes(key))}
                  onChange={e => {
                    const next = { ...overrides };
                    if (e.target.checked === data.groups[group].includes(key)) delete next[key];
                    else next[key] = e.target.checked;
                    setOverrides(next);
                  }} />
                {key in overrides && <small> Riêng</small>}
              </td>}
            </tr>)}</tbody>
          </table>
        </div>}
        {!matrix && <>
          {count > 0 && <button className="button" onClick={() => setOverrides({})}>Bỏ {count} quyền riêng, dùng theo nhóm</button>}
          <label>Phạm vi nhà máy
            <select className="input" value={scope === undefined ? 'keep' : scope === null ? 'all' : 'pick'}
              onChange={e => setScope(e.target.value === 'keep' ? undefined : e.target.value === 'all' ? null : [])}>
              {!single && <option value="keep">Giữ nguyên phạm vi từng người</option>}
              <option value="all">Tất cả nhà máy trong phạm vi công ty</option>
              <option value="pick">Chỉ các nhà máy được chọn</option>
            </select>
          </label>
          {scope === null && group && single?.role !== 'admin' && (overrides.view_all ?? data.groups[group].includes('view_all')) &&
            <div className="note note-warn">Người này sẽ thấy tài sản của mọi nhà máy trong công ty. Chọn nhà máy cụ thể nếu chỉ phụ trách một nơi.</div>}
          {scope && <div className="plant-list">
            {stale.length > 0 && <button className="button" onClick={() => setScope(scope.filter(id => !stale.includes(id)))}>
              Bỏ nhà máy ngoài phạm vi hiện tại ({stale.join(', ')})
            </button>}
            {plants.map(p => {
              const id = p.company_code + ':' + p.plant;
              return <label key={id}><input type="checkbox" checked={scope.includes(id)}
                onChange={() => setScope(toggle(scope, id))} /> {p.company_code} · {p.plant} · {p.plant_name}</label>;
            })}
            {!plants.length && <span>Không có nhà máy chung trong phạm vi đã chọn.</span>}
            {!scope.length && <strong>Chưa chọn nhà máy nào. Người dùng sẽ không thấy dữ liệu.</strong>}
          </div>}
        </>}
        <small className="muted">Cần quyền xem để dùng các chức năng khác. Chức danh không thay đổi quyền quản trị hệ thống.</small>
      </>}
    </div>
    <footer className="modal-footer">
      <button className="button" disabled={busy} onClick={onClose}>Hủy</button>
      <button className="button button-primary" disabled={busy || !data || stale.length > 0 || (!matrix && !group)} onClick={save}>
        {busy ? 'Đang lưu…' : matrix ? 'Lưu ma trận' : 'Lưu phân quyền'}
      </button>
    </footer>
  </Modal>;
}
