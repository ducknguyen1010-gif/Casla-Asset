import { useEffect, useState, type FormEvent } from 'react';
import { showDialog } from '../../../design-system/dialog';
import { getPeople, transferAssets, type Person } from '../lib/api';
import type { AssetViewModel } from '../lib/assets';

const SHOWN = 5;

/** Suggestions for the inputs that take a person's code. */
export function PeopleOptions({ id, people }: { id: string; people: Person[] }) {
  return <datalist id={id}>
    {people.map(p => <option key={p.identifier} value={`${p.identifier} - ${p.name}`} />)}
  </datalist>;
}

export const personCode = (value: unknown) => String(value ?? '').split(' - ')[0]!.trim();

export function TransferDialog({ assets, versions, onClose, onSaved }: {
  assets: AssetViewModel[];
  versions: Record<string, number>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [people, setPeople] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Books already saved when a later one fails: they must not be sent again with an old version.
  const [saved, setSaved] = useState<string[]>([]);
  useEffect(() => {
    void getPeople().then(setPeople).catch(() => setError('Không tải được danh sách nhân viên. Bạn vẫn có thể nhập mã.'));
  }, []);

  const books = new Map<string, AssetViewModel[]>();
  for (const asset of assets) {
    const key = `${asset.plant}-${asset.period}`;
    books.set(key, [...books.get(key) ?? [], asset]);
  }
  const close = () => saved.length ? onSaved() : onClose();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const holder = personCode(data.get('holder'));
    const usedBy = personCode(data.get('usedBy'));
    if (!holder && !usedBy) return setError('Chọn người quản lý mới hoặc người sử dụng mới.');
    setBusy(true);
    setError('');
    const done = [...saved];
    for (const [key, items] of books) {
      if (done.includes(key)) continue;
      const [plant, period] = key.split('-') as [string, string];
      try {
        await transferAssets(plant, period, { version: versions[key] ?? 0,
          assets: items.map(({ document, assetCode }) => ({ document, assetCode })),
          ...(holder && { holder }), ...(usedBy && { usedBy }) });
        done.push(key);
      } catch (e) {
        setSaved(done);
        setError((done.length ? `Đã bàn giao xong ${done.join(', ')}. ` : '') +
          `Nhà máy ${plant}: ${e instanceof Error ? e.message : 'không lưu được.'}`);
        setBusy(false);
        return;
      }
    }
    onSaved();
  }

  return (
    <dialog ref={showDialog} className="casla-dialog" aria-labelledby="transfer-title"
      onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
      <form className="modal-card export-modal-card" onSubmit={submit}>
        <h2 id="transfer-title">Giao, bàn giao tài sản</h2>
        <div>
          <strong>{assets.length} tài sản{books.size > 1 ? ` thuộc ${books.size} sổ` : ''}</strong>
          <ul className="transfer-list">
            {assets.slice(0, SHOWN).map(a => <li key={a.key}>
              <strong>{a.assetCode}</strong> · {a.assetName}<br />
              <span className="cell-muted">Quản lý: {a.holder || 'chưa giao'} · Sử dụng: {a.usedBy || 'chưa ghi'}</span>
            </li>)}
            {assets.length > SHOWN && <li>và {assets.length - SHOWN} tài sản khác</li>}
          </ul>
        </div>
        <fieldset className="asset-fields" disabled={busy}>
          <label>Người quản lý mới
            <input name="holder" list="transfer-people" maxLength={200} autoComplete="off" placeholder="Nhập mã hoặc họ tên" />
          </label>
          <label>Người sử dụng mới
            <input name="usedBy" list="transfer-people" maxLength={200} autoComplete="off" placeholder="Để trống nếu không đổi" />
          </label>
          <PeopleOptions id="transfer-people" people={people} />
        </fieldset>
        <p>Ô để trống giữ nguyên người hiện tại. Hệ thống ghi nhật ký người giao, người nhận và thời điểm.</p>
        {error && <p role="alert" className="notice notice-error">{error}</p>}
        <div className="page-actions">
          <button className="btn" type="button" disabled={busy} onClick={close}>{saved.length ? 'Đóng' : 'Hủy'}</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Xác nhận bàn giao'}</button>
        </div>
      </form>
    </dialog>
  );
}
