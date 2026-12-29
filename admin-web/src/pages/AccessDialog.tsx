import { useEffect, useState } from 'react';
import { PeoplePicker, PlantPicker } from '../components/ScopePicker';
import { ErrorNote, Modal } from '../components/ui';
import { ALL_COMPANIES, actions, titleIds, titleScopes, getAccess, saveAccess, getMasterData, type Group, type Right,
  type MasterPlant, type User, type Assignment } from '../lib/api';
import { describeError } from '../lib/messages';

const rights = Object.keys(actions) as Right[];

/** Access of the given people. */
export function AccessDialog({ users, onClose, onSaved }: {
  users: User[]; onClose: () => void; onSaved: () => void;
}) {
  const single = users.length === 1 ? users[0] : undefined;
  const [data, setData] = useState<Awaited<ReturnType<typeof getAccess>>>();
  const [plants, setPlants] = useState<MasterPlant[]>([]);
  const [group, setGroup] = useState<Group | ''>(single?.access?.group ?? '');
  const [overrides, setOverrides] = useState<Assignment['overrides']>(single?.access?.overrides ?? {});
  const [scope, setScope] = useState<Assignment['plants'] | undefined>(single?.access?.plants);
  const [people, setPeople] = useState(single?.access?.people ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void Promise.all([getAccess(), getMasterData()]).then(([result, master]) => {
      if (users.some(u => u.revision !== result.revision)) {
        setError('Danh sách đã cũ. Đóng cửa sổ và tải lại trang để lấy quyền mới nhất.');
        return;
      }
      setPlants((master.plants ?? []).filter(p => users.every(u =>
        u.company_code === '*' || u.company_code === p.company_code)));
      setData(result);
    }).catch(e => setError(describeError(e)));
  }, [users]);

  const base = (data && group && data.groups[group]) || [];
  const seesAll = data && group && (overrides.view_all ?? base.includes('view_all'));
  const byPeople = single && single.role !== 'admin' && group && data && !seesAll;

  async function save() {
    if (!data || busy || !group) return;
    setBusy(true);
    try {
      await saveAccess({ revision: data.revision, ids: users.map(u => u.id), group, overrides, plants: scope,
        ...(byPeople && { people }) });
      onSaved();
    } catch (e) { setError(describeError(e)); setBusy(false); }
  }

  const count = Object.keys(overrides).length;
  const stale = scope?.filter(id => !plants.some(p => p.company_code + ':' + p.plant === id)) ?? [];
  const content = <>
    <div className="modal-body stack">
      <ErrorNote message={error} />
      {!data && !error && <span role="status">Đang tải quyền…</span>}
      {data && <>
          <>
            <label>Chức danh nghiệp vụ
              <select className="input" value={group} onChange={e => {
                setGroup(e.target.value as Group); setOverrides({});
              }}>
                <option disabled value="">Chọn chức danh</option>
                {titleIds(data.names).map(g => <option key={g} value={g}>{data.names[g]}</option>)}
              </select>
              {group && titleScopes[group] && <small className="muted">{titleScopes[group]}</small>}
            </label>
            {group === 'director' && single?.role === 'user' && single.company_code !== ALL_COMPANIES &&
              <div className="note">Tài khoản này chỉ thuộc công ty {single.company_code}. Để phụ trách nhiều công ty, vào <strong>Sửa tài khoản</strong>, chọn phạm vi <strong>Tất cả công ty</strong>, rồi chọn công ty tại đây.</div>}
            {!single && <div className="note note-warn">Lưu sẽ thay thế chức danh và quyền riêng của {users.length} người. Phạm vi công ty và nhân viên phụ trách giữ nguyên.</div>}
            {single && single.access && Object.keys(single.access.overrides).length > 0 && group !== single.access.group &&
              <div className="note note-warn">Đổi chức danh sẽ thay thế các quyền riêng đã lưu.</div>}
            {single?.role === 'admin' && <div className="note">Quản trị viên luôn xem và thao tác được trên toàn bộ tài sản, bảng bên dưới không giới hạn tài khoản này.</div>}
            {group === 'legacy' && <div className="note note-warn">Chưa gán dùng quyền chung của tài khoản cũ. Kiểm tra kỹ các ô bên dưới.</div>}
          </>
        {group && <div className="table-wrap">
          <table className="table access-grid">
            <thead><tr><th>Chức năng</th><th>Theo nhóm</th><th>Thực tế</th></tr></thead>
            <tbody>{rights.map(key => <tr key={key}><th scope="row">{actions[key]}</th>
              <td>{base.includes(key) && (key === 'view' || base.includes('view')) ? 'Có' : 'Không'}</td>
              <td>
                <input type="checkbox" aria-label={actions[key]}
                  disabled={key !== 'view' && !(overrides.view ?? base.includes('view'))}
                  checked={(key === 'view' || (overrides.view ?? base.includes('view'))) &&
                    (overrides[key] ?? base.includes(key))}
                  onChange={e => {
                    const next = { ...overrides };
                    if (e.target.checked === base.includes(key)) delete next[key];
                    else next[key] = e.target.checked;
                    setOverrides(next);
                  }} />
                {key in overrides && <small> Riêng</small>}
              </td>
            </tr>)}</tbody>
          </table>
        </div>}
          <>
          {count > 0 && <button className="button" onClick={() => setOverrides({})}>Bỏ {count} quyền riêng, dùng theo nhóm</button>}
          <label>Phạm vi nhà máy
            <select className="input" value={scope === undefined ? 'keep' : scope === null ? 'all' : 'pick'}
              onChange={e => setScope(e.target.value === 'keep' ? undefined : e.target.value === 'all' ? null : [])}>
              {!single && <option value="keep">Giữ nguyên phạm vi từng người</option>}
              <option value="all">Tất cả nhà máy trong phạm vi công ty</option>
              <option value="pick">Chỉ các nhà máy được chọn</option>
            </select>
          </label>
          {scope === null && seesAll && single?.role !== 'admin' &&
            <div className="note note-warn">Người này sẽ thấy tài sản của mọi nhà máy trong {single?.company_code === ALL_COMPANIES ? 'tất cả công ty' : 'công ty'}. Chọn nhà máy cụ thể nếu chỉ phụ trách một nơi.</div>}
          {scope && <div className="plant-list">
            {stale.length > 0 && <button className="button" onClick={() => setScope(scope.filter(id => !stale.includes(id)))}>
              Bỏ nhà máy ngoài phạm vi hiện tại ({stale.join(', ')})
            </button>}
            <PlantPicker plants={plants} value={scope} onChange={setScope} />
            {!plants.length && <span>Không có nhà máy chung trong phạm vi đã chọn.</span>}
            {!scope.length && <strong>Chưa chọn nhà máy nào. Người dùng sẽ không thấy dữ liệu.</strong>}
          </div>}
          {byPeople && <PeoplePicker company={single.company_code} self={single.id} value={people} onChange={setPeople} />}
          {byPeople && group === 'lead' && !people.length &&
            <div className="note note-warn">Chưa chọn nhân viên nào. Người này chỉ thấy tài sản của chính mình.</div>}
          <div className="note">Muốn giao một số tài sản cụ thể: tại trang Người dùng, bấm Giao tài sản ở dòng của người đó.</div>
          </>
        <small className="muted">Cần quyền xem để dùng các chức năng khác. Chức danh không thay đổi quyền quản trị hệ thống.</small>
      </>}
    </div>
    <footer className="modal-footer">
      <button className="button" disabled={busy} onClick={onClose}>Hủy</button>
      <button className="button button-primary" disabled={busy || !data || stale.length > 0 || !group} onClick={save}>
        {busy ? 'Đang lưu…' : 'Lưu phân quyền'}
      </button>
    </footer>
  </>;
  return <Modal wide title={single ? 'Phân quyền · ' + single.identifier :
    'Gán chức danh cho ' + users.length + ' người'} onClose={onClose} busy={busy}>{content}</Modal>;
}
