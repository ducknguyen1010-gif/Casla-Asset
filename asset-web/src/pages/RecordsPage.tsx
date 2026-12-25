import { ClipboardList, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { type CountRecord, formatNumber, formatPeriod, plain } from '../lib/assets';

export function RecordsPage({
  records,
  showScopeColumn = false,
}: {
  records: CountRecord[];
  showScopeColumn?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [showDeleted, setShowDeleted] = useState(true);

  const rows = useMemo(() => {
    const q = plain(query.trim());
    return [...records]
      .sort((a, b) => b.stt - a.stt)
      .filter((r) => {
        if (!showDeleted && r.deleted) return false;
        if (!q) return true;
        return plain([r.assetCode, r.assetName, r.document, r.departmentName, r.taker, r.device, r.note].join(' ')).includes(q);
      });
  }, [records, query, showDeleted]);

  return (
    <section className="page">
      <header className="page-head">
        <div>
          <h1>Lịch sử kiểm kê</h1>
          <p>Toàn bộ các lượt quét ghi nhận trong kỳ (mới nhất ở trên).</p>
        </div>
      </header>

      <div className="surface">
        <div className="toolbar">
          <label className="search-box">
            <Search size={16} aria-hidden="true" />
            <span className="sr-only">Tìm kiếm lịch sử kiểm kê</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Tìm mã TS, người kiểm kê, thiết bị, ghi chú…"
            />
          </label>
          <label className="inline-check">
            <input type="checkbox" checked={showDeleted} onChange={(event) => setShowDeleted(event.target.checked)} />
            Hiện dòng đã đánh dấu xoá
          </label>
        </div>

        {rows.length === 0 ? (
          <div className="empty">
            <span className="empty-icon">
              <ClipboardList size={20} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <strong>Chưa có lượt kiểm kê nào</strong>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>STT</th>
                  {showScopeColumn ? <th>Nhà máy / Kỳ</th> : null}
                  <th>Tài sản</th>
                  <th>Bộ phận</th>
                  <th>SL KK</th>
                  <th>Trạng thái</th>
                  <th>Người KK / Thiết bị</th>
                  <th>Thời gian</th>
                  <th>Ghi chú</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((rec, idx) => (
                  <tr key={rec.transactionId || `${rec.plant ?? ''}-${rec.period ?? ''}-${rec.stt}-${idx}`} className={rec.deleted ? 'row-deleted' : undefined}>
                    <td className="num">{rec.stt}</td>
                    {showScopeColumn ? (
                      <td>
                        <span className="cell-title mono">{rec.plant || '-'}</span>
                        <span className="cell-sub">{rec.period ? `Kỳ ${formatPeriod(rec.period)}` : '-'}</span>
                      </td>
                    ) : null}
                    <td>
                      <div className="asset-name">
                        <span className="cell-title">{rec.assetName || '-'}</span>
                        <span className="tag">{rec.assetCode}</span>
                      </div>
                    </td>
                    <td>{rec.departmentName || rec.departmentCode || '-'}</td>
                    <td className="num">{formatNumber(rec.countedQuantity)}</td>
                    <td>{rec.deleted ? 'Đã đánh dấu xoá' : rec.statusLabel || '-'}</td>
                    <td>
                      <span className="cell-title">{rec.taker || '-'}</span>
                      <span className="cell-sub">{rec.device || '-'}</span>
                    </td>
                    <td className="mono">{rec.performedAt || rec.syncedAt || '-'}</td>
                    <td>{rec.note || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="table-foot">
          <span>
            {formatNumber(rows.length)} / {formatNumber(records.length)} lượt quét
          </span>
        </div>
      </div>
    </section>
  );
}
