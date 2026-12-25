import { showDialog } from '../../../design-system/dialog';
import { Printer, X } from 'lucide-react';
import { type AssetViewModel, qrSvgDataUrl } from '../lib/assets';

export function PrintLabelsModal({ assets, onClose, onPrint }: { onPrint: () => void; assets: AssetViewModel[]; onClose: () => void }) {
  if (assets.length === 0) return null;

  return (
    <dialog
      className="casla-dialog modal-backdrop"
      ref={showDialog}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      aria-label="In tem tài sản"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-head no-print">
          <div>
            <h2>In tem QR tài sản ({assets.length} tem)</h2>
            <p className="cell-muted">Mã BP được lưu trong QR. In thử một tem ở tỷ lệ 100% trước khi in cả lô.</p>
          </div>
          <div className="drawer-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={onPrint}>
              <Printer size={15} aria-hidden="true" />
              In tem
            </button>
            <button type="button" className="icon-button" aria-label="Đóng" onClick={onClose}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="labels-grid">
          {assets.map((asset) => (
            <AssetLabel key={asset.key} asset={asset} />
          ))}
        </div>
      </div>
    </dialog>
  );
}

export function AssetLabel({ asset }: { asset: AssetViewModel }) {
  return (
    <article className="asset-label" aria-label={`Tem tài sản ${asset.assetCode}`}>
      <img src={qrSvgDataUrl(asset)} alt={`QR ${asset.assetCode}`} />
      <div><b>Mã CT:</b> {asset.companyCode || '—'}</div>
      <div><b>Mã TS:</b> {asset.assetCode}</div>
      <div><b>Tên TS:</b> {asset.assetName || '—'}</div>
      <div><b>BP Sử dụng:</b> {asset.departmentName || '—'}</div>
      <div><b>Ngày đưa vào sử dụng:</b> {asset.inServiceDate || '—'}</div>
    </article>
  );
}
