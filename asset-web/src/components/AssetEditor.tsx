import { useEffect, useState, type FormEvent } from 'react';
import { showDialog } from '../../../design-system/dialog';
import { changeAsset, getMaster, type MasterData, type PeriodSummary } from '../lib/api';
import { formatPeriod, splitStatus, type AssetViewModel } from '../lib/assets';

export type AssetEdit = { operation: 'create'; asset?: undefined } |
  { operation: 'update' | 'archive'; asset: AssetViewModel };

export function AssetEditor({ edit, periods, versions, onClose, onSaved }: {
  edit: AssetEdit;
  periods: PeriodSummary[];
  versions: Record<string, number>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { operation, asset } = edit;
  const archive = operation === 'archive';
  const title = archive ? 'Đánh dấu xóa' : asset ? 'Sửa tài sản' : 'Tạo tài sản';
  const books = periods.filter(p => versions[`${p.plant}-${p.period}`]);
  const [scope, setScope] = useState(asset ? `${asset.plant}-${asset.period}` :
    books.length === 1 ? `${books[0]!.plant}-${books[0]!.period}` : '');
  const [plant, period] = scope.split('-');
  const [master, setMaster] = useState<MasterData>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!archive) void getMaster().then(setMaster).catch(() => setError('Không tải được danh mục. Đóng và mở lại để thử lại.'));
  }, [archive]);

  const departments = master?.departments.filter(d => d.plant === plant) ?? [];
  const statusCode = splitStatus(asset?.bookStatus).code;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const version = versions[scope];
    if (busy || !plant || !period || !version) return;
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? '').trim();
    setBusy(true);
    setError('');
    try {
      await changeAsset(plant, period, {
        operation, version,
        document: asset?.document ?? text('document'),
        assetCode: asset?.assetCode ?? text('assetCode'),
        ...(!archive && {
          assetName: text('assetName'), departmentCode: text('departmentCode'),
          unit: text('unit'), quantity: Number(text('quantity')), statusCode: text('statusCode'),
        }),
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không lưu được tài sản.');
      setBusy(false);
    }
  }

  return (
    <dialog ref={showDialog} className="casla-dialog" aria-labelledby="asset-editor-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
      <form className="modal-card export-modal-card" onSubmit={submit}>
        <h2 id="asset-editor-title">{title}</h2>
        {asset ? (
          <p><strong>{asset.assetCode} · {asset.assetName}</strong><br />
            Nhà máy {plant} · Kỳ {formatPeriod(asset.period!)} · Chứng từ {asset.document}</p>
        ) : (
          <label>Nhà máy và kỳ sổ sách
            <select required value={scope} onChange={e => setScope(e.target.value)}>
              <option value="">Chọn sổ cần thêm tài sản</option>
              {books.map(p => <option key={p.plant + p.period} value={p.plant + '-' + p.period}>
                {p.plant} · {p.plant_name} · {formatPeriod(p.period)}
              </option>)}
            </select>
          </label>
        )}
        {archive ? (
          <p>Dòng này sẽ ẩn khỏi danh sách, báo cáo tài sản và tem QR của kỳ trên. Sổ vẫn giữ dòng gốc và lịch sử kiểm kê.</p>
        ) : (
          <fieldset className="asset-fields" disabled={busy || !master}>
            {!asset && <>
              <label>Chứng từ<input name="document" required maxLength={60} /></label>
              <label>Mã tài sản<input name="assetCode" required maxLength={40} /></label>
            </>}
            <label>Tên tài sản<input name="assetName" required maxLength={300} defaultValue={asset?.assetName} /></label>
            <label>Bộ phận sử dụng
              <select key={scope + Boolean(master)} name="departmentCode" required defaultValue={asset?.departmentCode ?? ''}>
                <option value="">Chọn bộ phận</option>
                {asset?.departmentCode && !departments.some(d => d.code === asset.departmentCode) &&
                  <option value={asset.departmentCode}>{asset.departmentCode} · Giữ bộ phận cũ</option>}
                {departments.map(d => <option key={d.code} value={d.code}>{d.code} · {d.name}</option>)}
              </select>
            </label>
            <label>Đơn vị tính<input name="unit" required maxLength={30} defaultValue={asset?.unit} /></label>
            <label>Số lượng sổ sách<input type="number" name="quantity" required min="0" max="1000000000" step="any" defaultValue={asset?.bookQuantity ?? 1} /></label>
            <label>Trạng thái
              <select key={String(Boolean(master))} name="statusCode" required defaultValue={statusCode}>
                <option value="">Chọn trạng thái</option>
                {master?.statuses.map(s => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
              </select>
            </label>
          </fieldset>
        )}
        {error && <p role="alert" className="notice notice-error">{error}</p>}
        <div className="page-actions">
          <button className="btn" type="button" disabled={busy} onClick={onClose}>Hủy</button>
          <button className={archive ? 'btn archive-action' : 'btn btn-primary'}
            disabled={busy || (!archive && !master) || !versions[scope]}>
            {busy ? 'Đang lưu…' : archive ? title : 'Lưu tài sản'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
