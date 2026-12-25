import { CalendarRange, Download } from 'lucide-react';
import type { ExportScope, PeriodSummary } from '../lib/api';
import { formatDateTime, formatNumber, formatPeriod } from '../lib/assets';

export function PeriodsPage({
  periods,
  activeKeys,
  onSelectPeriod,
  onOpenExport,
}: {
  periods: PeriodSummary[];
  activeKeys: Set<string>;
  onSelectPeriod: (period: PeriodSummary) => void;
  onOpenExport?: (scope: ExportScope, period?: PeriodSummary) => void;
}) {
  return (
    <section className="page">
      <header className="page-head">
        <div>
          <h1>Nhà máy &amp; Kỳ kiểm kê</h1>
          <p>Chọn kỳ kiểm kê để xem chi tiết.{onOpenExport && ' Bạn có thể xuất báo cáo theo kỳ, quý, năm hoặc khoảng kỳ.'}</p>
        </div>
        {onOpenExport && periods.length > 0 ? (
          <div className="page-actions">
            <button type="button" className="btn" onClick={() => onOpenExport('range')}>
              <Download size={16} aria-hidden="true" />
              Xuất theo khoảng kỳ
            </button>
            <button type="button" className="btn" onClick={() => onOpenExport('quarter')}>
              <Download size={16} aria-hidden="true" />
              Xuất theo quý
            </button>
            <button type="button" className="btn btn-primary" onClick={() => onOpenExport('year')}>
              <Download size={16} aria-hidden="true" />
              Xuất theo năm
            </button>
          </div>
        ) : null}
      </header>

      <div className="surface">
        {periods.length === 0 ? (
          <div className="empty">
            <span className="empty-icon">
              <CalendarRange size={20} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <strong>Chưa có kỳ kiểm kê nào</strong>
            <p>Hãy tải dữ liệu danh mục và dữ liệu kiểm kê trên trang quản trị trước.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Công ty</th>
                  <th>Plant</th>
                  <th>Tên nhà máy</th>
                  <th>Kỳ</th>
                  <th>Dữ liệu KK</th>
                  <th>Lượt kiểm kê</th>
                  <th>Cập nhật dữ liệu KK</th>
                  <th>Quét gần nhất</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {periods.map((p) => {
                  const key = `${p.plant}-${p.period}`;
                  const isActive = activeKeys.has(key);
                  return (
                    <tr
                      key={key}
                      className="row-link"
                      onClick={() => onSelectPeriod(p)}
                    >
                      <td>
                        <span className="cell-title">{p.company_name || p.company_code}</span>
                        <span className="cell-sub mono">{p.company_code}</span>
                      </td>
                      <td className="mono">{p.plant}</td>
                      <td>
                        <span className="cell-title">{p.plant_name}</span>
                      </td>
                      <td className="mono">
                        <span className="period-cell-inline">
                          <span>{formatPeriod(p.period)}</span>
                          {isActive ? <span className="period-active-badge">Đang xem</span> : null}
                        </span>
                      </td>
                      <td className="num">{formatNumber(p.book_rows)}</td>
                      <td className="num">{formatNumber(p.active_counted_rows)}</td>
                      <td>{formatDateTime(p.book_updated_at)}</td>
                      <td>{formatDateTime(p.last_counted_at)}</td>
                      <td onClick={(event) => event.stopPropagation()}>
                        {onOpenExport && <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onOpenExport('period', p)}
                        >
                          <Download size={14} aria-hidden="true" />
                          Xuất Excel
                        </button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
