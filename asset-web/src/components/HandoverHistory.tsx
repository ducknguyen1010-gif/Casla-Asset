import { useEffect, useState } from 'react';
import { type Handover, getHandovers } from '../lib/api';
import { type AssetViewModel, formatDateTime, formatPeriod } from '../lib/assets';

const SOURCE: Record<string, string> = {
  'asset.transfer': 'Bàn giao',
  'asset.update': 'Sửa tài sản',
  'asset.create': 'Tạo tài sản',
  'book.uploaded': 'Nhập Excel',
};

/** Who managed or used the asset, in every period of its plant. */
export function HandoverHistory({ asset }: { asset: AssetViewModel }) {
  const { plant = '', period = '', document, assetCode, holder, usedBy } = asset;
  const [entries, setEntries] = useState<Handover[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setError('');
    getHandovers(plant, period, document, assetCode)
      .then(list => { if (current) setEntries(list); })
      .catch(e => { if (current) setError(e instanceof Error ? e.message : 'Không tải được lịch sử bàn giao.'); });
    return () => { current = false; };
    // A new manager or user means there is a new entry to show.
  }, [plant, period, document, assetCode, holder, usedBy]);

  return (
    <section className="surface" aria-labelledby="detail-handover-title">
      <div className="surface-head">
        <h2 id="detail-handover-title">Lịch sử bàn giao</h2>
        {entries && <span>{entries.length} lần</span>}
      </div>
      {error ? <p role="alert" className="notice notice-error">{error}</p>
        : !entries ? <p className="timeline-empty" role="status">Đang tải…</p>
        : !entries.length ? <p className="timeline-empty"><strong>Chưa có lần đổi người nào được ghi.</strong></p>
        : <ol className="timeline">
          {entries.map(entry => (
            <li key={entry.id} className="is-active" data-status="IN_USE">
              <span className="timeline-dot" aria-hidden="true" />
              <div>
                <strong className="timeline-title">
                  <span>{SOURCE[entry.action] ?? entry.action}{entry.by ? ` bởi ${entry.by}` : ''}</span>
                  {entry.period && <span className="detail-scope-chip">Kỳ {formatPeriod(entry.period)}</span>}
                </strong>
                {entry.changes.map((change, index) => (
                  <p key={index}>
                    {change.role === 'người quản lý' ? 'Quản lý' : 'Sử dụng'}: {change.before} → {change.after}
                    {change.document !== document ? ` (chứng từ ${change.document})` : ''}
                  </p>
                ))}
              </div>
              <time>{formatDateTime(entry.at)}</time>
            </li>
          ))}
        </ol>}
    </section>
  );
}
