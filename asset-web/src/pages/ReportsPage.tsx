import { Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { type AssetViewModel, STATE_META, formatNumber, formatPeriod, inventoryReports } from '../lib/assets';

export function ReportsPage({ onPrint, assets, scopeTitle, onSelect }: {
  onPrint?: () => void;
  assets: AssetViewModel[];
  scopeTitle: string;
  onSelect: (asset: AssetViewModel) => void;
}) {
  const { progress, issues } = useMemo(() => inventoryReports(assets), [assets]);
  const [state, setState] = useState('');
  const rows = state ? issues.filter(a => a.inventoryState === state) : issues;

  return (
    <section className="page reports">
      <header className="page-head">
        <div>
          <h1>Báo cáo kiểm kê</h1>
          <p>{scopeTitle}</p>
        </div>
        {onPrint && <button className="btn btn-primary no-print" disabled={!assets.length} onClick={onPrint}>
          <Printer size={16} aria-hidden="true" /> In / Lưu PDF
        </button>}
      </header>
      {!assets.length ? <p className="empty">Không có dữ liệu trong phạm vi đã chọn.</p> : (
        <>
          <section className="surface">
            <header className="surface-head">
              <div>
                <h2>Tiến độ theo nhà máy</h2>
                <p className="cell-muted">Tính theo dòng sổ sách. Mỗi tài sản trên một chứng từ lấy trạng thái của kỳ gần nhất có dữ liệu.</p>
              </div>
            </header>
            <div className="table-wrap">
              <table className="plant-progress" aria-label="Tiến độ theo nhà máy">
                <thead><tr>
                  <th>Công ty / Nhà máy</th><th>Sổ sách</th><th>Đã kiểm</th><th>Chưa kiểm</th>
                  <th>Chênh lệch</th><th>Ngoài CT</th><th>Tiến độ</th>
                </tr></thead>
                <tbody>
                  {progress.map(r => (
                    <tr key={JSON.stringify([r.company, r.plant])}>
                      <td data-label="Công ty / Nhà máy"><strong>{r.company} / {r.plant}</strong><div className="cell-muted">{r.name}</div></td>
                      <td data-label="Sổ sách">{formatNumber(r.total)}</td><td data-label="Đã kiểm">{formatNumber(r.counted)}</td>
                      <td data-label="Chưa kiểm">{formatNumber(r.UNCOUNTED)}</td><td data-label="Chênh lệch">{formatNumber(r.DIFF)}</td><td data-label="Ngoài CT">{formatNumber(r.EXTRA)}</td>
                      <td data-label="Tiến độ">{r.percent === null ? 'Không có sổ' : (
                        <span className="progress-inline">
                          <span className="progress-track"><span className="progress-fill" style={{ display: 'block', width: r.percent + '%' }} /></span>
                          {r.percent}%
                        </span>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="surface">
            <header className="surface-head">
              <h2>Cần đối soát ({formatNumber(rows.length)})</h2>
              <select className="no-print" aria-label="Lọc lý do đối soát" value={state} onChange={e => setState(e.target.value)}>
                <option value="">Tất cả lý do</option>
                <option value="UNCOUNTED">Chưa kiểm kê</option>
                <option value="DIFF">Chênh lệch</option>
                <option value="EXTRA">Ngoài chứng từ</option>
              </select>
              <span className="print-filter">{state && STATE_META[state as keyof typeof STATE_META].label}</span>
            </header>
            {!rows.length ? <p className="empty">Không có dòng cần đối soát theo bộ lọc này.</p> : (
              <div className="table-wrap">
                <table aria-label="Tài sản cần đối soát">
                  <thead><tr>
                    <th>Nhà máy / Kỳ</th><th>Tài sản</th><th>Chứng từ / BP</th><th>ĐVT</th>
                    <th>Sổ sách</th><th>Thực tế</th><th>Lệch</th><th>Lý do</th>
                  </tr></thead>
                  <tbody>
                    {rows.map(a => (
                      <tr key={a.key}>
                        <td data-label="Nhà máy / Kỳ">{a.plant}<div className="cell-muted">{a.period && formatPeriod(a.period)}</div></td>
                        <td data-label="Tài sản"><button className="report-code mono" onClick={() => onSelect(a)}>{a.assetCode}</button>
                          <div>{a.assetName}</div></td>
                        <td data-label="Chứng từ / BP">{a.document}<div className="cell-muted">{a.departmentCode}</div></td>
                        <td data-label="ĐVT">{a.unit}</td><td data-label="Sổ sách">{a.outOfDocument ? '—' : formatNumber(a.bookQuantity)}</td>
                        <td data-label="Thực tế">{a.scanCount ? formatNumber(a.countedQuantity) : '—'}</td>
                        <td data-label="Lệch">{a.inventoryState === 'DIFF' ? formatNumber(a.difference) : '—'}</td>
                        <td data-label="Lý do">{STATE_META[a.inventoryState].label}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
