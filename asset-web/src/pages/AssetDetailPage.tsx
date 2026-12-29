import { AssetLabel } from '../components/PrintLabelsModal';
import { HandoverHistory } from '../components/HandoverHistory';
import { ArrowLeft, ImageIcon, Printer } from 'lucide-react';
import { type AssetMediaItem, resolveMediaUrl } from '../lib/api';
import { type AssetViewModel, STATE_META, formatNumber, formatPeriod } from '../lib/assets';

export function AssetDetailPage({
  asset,
  mediaItem,
  backLabel,
  onBack,
  rights,
  onPrintSingle,
  onTransfer,
  onEdit,
  showPeriodMeta = false,
}: {
  asset: AssetViewModel;
  mediaItem?: AssetMediaItem | null;
  backLabel: string;
  onBack: () => void;
  onEdit?: (operation: 'update' | 'archive' | 'repair') => void;
  onTransfer?: () => void;
  rights: string[];
  onPrintSingle?: (asset: AssetViewModel) => void;
  showPeriodMeta?: boolean;
}) {
  const deletedCount = asset.records.filter((r) => r.deleted).length;
  const activeCount = asset.records.length - deletedCount;
  const diffClass = asset.difference > 0 ? 'diff-pos' : asset.difference < 0 ? 'diff-neg' : '';
  const diffText = asset.difference > 0 ? `+${formatNumber(asset.difference)}` : formatNumber(asset.difference);

  return (
    <section className="page">
      <button type="button" className="back-link" onClick={onBack}>
        <ArrowLeft size={15} aria-hidden="true" />
        {backLabel}
      </button>

      <header className="detail-head">
        <div className="detail-title">
          <div className="detail-title-meta">
            <span className="tag">{asset.assetCode}</span>
            <span className="status" data-status={STATE_META[asset.inventoryState].semantic}>
              {STATE_META[asset.inventoryState].label}
            </span>
            {asset.plant || asset.period ? (
              <span className="detail-scope-chip">
                {[
                  asset.plant ? `${asset.plant}${asset.plantName ? ` · ${asset.plantName}` : ''}` : '',
                  asset.period ? `Kỳ ${formatPeriod(asset.period)}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            ) : null}
          </div>
          <h1>{asset.assetName || 'Tài sản chưa có tên'}</h1>
          <p>
            {asset.departmentName || asset.departmentCode || 'Chưa phân bộ phận'} · Chứng từ {asset.document || '-'}
          </p>
        </div>

        <div className="page-actions">
          {onEdit && <>
            {rights.includes('repair') && <button className="btn" onClick={() => onEdit('repair')}>Cập nhật sửa chữa</button>}
            {onTransfer && <button className="btn" onClick={onTransfer}>Bàn giao</button>}
            {rights.includes('update') && <button className="btn" onClick={() => onEdit('update')}>Sửa tài sản</button>}
            {rights.includes('archive') && <button className="btn archive-action"  onClick={() => onEdit('archive')}>Đánh dấu xóa</button>}
          </>}
          {onPrintSingle && <button type="button" className="btn btn-primary" onClick={() => onPrintSingle(asset)}>
            <Printer size={16} aria-hidden="true" />
            In tem QR
          </button>}
        </div>
      </header>

      <div className="detail-metrics" aria-label="Tổng hợp số liệu tài sản">
        <div className="surface detail-metric">
          <span>SL sổ sách</span>
          <strong className="num">
            {formatNumber(asset.bookQuantity)}
            {asset.unit ? <small>{asset.unit}</small> : null}
          </strong>
        </div>
        <div className="surface detail-metric">
          <span>SL kiểm kê</span>
          <strong className="num">
            {asset.scanCount ? formatNumber(asset.countedQuantity) : '—'}
            {asset.unit ? <small>{asset.unit}</small> : null}
          </strong>
        </div>
        <div className="surface detail-metric">
          <span>Chênh lệch</span>
          <strong className={`num ${diffClass}`}>
            {asset.scanCount && !asset.outOfDocument ? diffText : '—'}
            {asset.unit ? <small>{asset.unit}</small> : null}
          </strong>
        </div>
        <div className="surface detail-metric">
          <span>Lượt quét</span>
          <strong className="num">
            {formatNumber(asset.records.length)}
            {deletedCount > 0 ? <small>{activeCount} hiệu lực · {deletedCount} xoá</small> : <small>trong phạm vi xem</small>}
          </strong>
        </div>
      </div>

      <div className="detail-grid">
        <div className="detail-main">
          <section className="surface" aria-labelledby="detail-facts-title">
            <div className="surface-head">
              <h2 id="detail-facts-title">Thông tin tài sản</h2>
            </div>
            <dl className="facts">
              <div>
                <dt>Mã tài sản</dt>
                <dd className="mono">{asset.assetCode}</dd>
              </div>
              <div>
                <dt>Chứng từ</dt>
                <dd className="mono">{asset.document || '-'}</dd>
              </div>
              <div>
                <dt>Công ty</dt>
                <dd>
                  {asset.companyCode
                    ? `${asset.companyCode}${asset.companyName ? ` · ${asset.companyName}` : ''}`
                    : <span className="facts-empty">Chưa rõ</span>}
                </dd>
              </div>
              <div>
                <dt>Nhà máy</dt>
                <dd>
                  {asset.plant
                    ? `${asset.plant}${asset.plantName ? ` · ${asset.plantName}` : ''}`
                    : <span className="facts-empty">Chưa rõ</span>}
                </dd>
              </div>
              <div>
                <dt>Kỳ báo cáo</dt>
                <dd className="mono">{asset.period ? formatPeriod(asset.period) : '-'}</dd>
              </div>
              <div>
                <dt>Đơn vị tính</dt>
                <dd>{asset.unit || <span className="facts-empty">-</span>}</dd>
              </div>
              <div>
                <dt>Mã bộ phận</dt>
                <dd className="mono">{asset.departmentCode || '-'}</dd>
              </div>
              <div>
                <dt>Bộ phận sử dụng</dt>
                <dd>{asset.departmentName || '-'}</dd>
              </div>
              <div>
                <dt>Người quản lý</dt>
                <dd>{asset.holder || <span className="facts-empty">Chưa giao</span>}</dd>
              </div>
              <div>
                <dt>Người sử dụng</dt>
                <dd>{asset.usedBy || <span className="facts-empty">Chưa ghi</span>}</dd>
              </div>
              <div>
                <dt>Trạng thái SS</dt>
                <dd>{asset.bookStatus || <span className="facts-empty">Ngoài sổ sách</span>}</dd>
              </div>
              <div>
                <dt>Trạng thái hiện tại</dt>
                <dd>{asset.latestStatus || asset.bookStatus || '-'}</dd>
              </div>
              <div>
                <dt>Người KK gần nhất</dt>
                <dd>{asset.latestTaker || <span className="facts-empty">Chưa kiểm kê</span>}</dd>
              </div>
              <div>
                <dt>Thiết bị / TG</dt>
                <dd>
                  {asset.latestDevice || asset.latestTime ? (
                    [asset.latestDevice, asset.latestTime].filter(Boolean).join(' · ')
                  ) : (
                    <span className="facts-empty">-</span>
                  )}
                </dd>
              </div>
            </dl>
          </section>

          {!asset.outOfDocument && asset.plant && asset.period && <HandoverHistory asset={asset} />}

          <section className="surface" aria-labelledby="detail-timeline-title">
            <div className="surface-head">
              <h2 id="detail-timeline-title">Lịch sử kiểm kê</h2>
              <span>{asset.records.length} lượt</span>
            </div>
            {asset.records.length > 0 ? (
              <ol className="timeline">
                {asset.records.map((rec, idx) => (
                  <li
                    key={rec.transactionId || `${rec.period ?? ''}-${rec.stt}-${idx}`}
                    className={rec.deleted ? undefined : 'is-active'}
                    data-status={rec.deleted ? 'DISPOSED' : 'IN_USE'}
                  >
                    <span className="timeline-dot" aria-hidden="true" />
                    <div>
                      <strong className="timeline-title">
                        <span>
                          {rec.taker || 'Không rõ'} · SL {formatNumber(rec.countedQuantity)}
                          {rec.deleted ? ' (Đã đánh dấu xoá)' : ''}
                        </span>
                        {(showPeriodMeta || rec.period) && rec.period ? (
                          <span className="detail-scope-chip">
                            {rec.plant ? `${rec.plant} · ` : ''}Kỳ {formatPeriod(rec.period)}
                          </span>
                        ) : null}
                      </strong>
                      <p>
                        {[
                          rec.statusLabel,
                          rec.device ? `Máy ${rec.device}` : '',
                          rec.note ? `Ghi chú: ${rec.note}` : '',
                          rec.deleted && rec.deletedBy ? `Xoá bởi ${rec.deletedBy} lúc ${rec.deletedAt}` : '',
                        ]
                          .filter(Boolean)
                          .join('. ')}
                      </p>
                    </div>
                    <time>{rec.performedAt || rec.syncedAt}</time>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="timeline-empty">
                <strong>Chưa có lượt quét nào.</strong> Tài sản này vẫn đang chờ kiểm kê trong phạm vi đã chọn.
              </p>
            )}
          </section>
        </div>

        <aside className="detail-side">
          {mediaItem ? (
            <figure className="asset-photo-card">
              <img src={resolveMediaUrl(mediaItem.image_url)} alt={asset.assetName || asset.assetCode} />
              {mediaItem.caption ? <figcaption>{mediaItem.caption}</figcaption> : null}
            </figure>
          ) : (
            <div className="asset-photo-empty">
              <ImageIcon size={24} strokeWidth={1.6} aria-hidden="true" />
              <span>Chưa có hình ảnh tài sản</span>
            </div>
          )}

          {onPrintSingle && <div className="detail-label-stack">
            <AssetLabel asset={asset} />
            <small className="cell-muted">Mã BP {asset.departmentCode || '—'} · Plant {asset.plant || '—'}</small>
            <button type="button" className="btn detail-print-btn" onClick={() => onPrintSingle(asset)}>
              <Printer size={15} aria-hidden="true" />
              In tem tài sản
            </button>
          </div>}
        </aside>
      </div>
    </section>
  );
}
