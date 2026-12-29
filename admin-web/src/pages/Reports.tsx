import { useCallback, useEffect, useState } from 'react';
import { Badge, ErrorNote } from '../components/ui';
import { type ReportSummary, exportReportExcel, listReports } from '../lib/api';
import { describeError, formatDateTime } from '../lib/messages';

const formatPeriod = (period: string) => `${period.slice(0, 2)}/20${period.slice(2)}`;

export function ReportsPage() {
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [exporting, setExporting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReports((await listReports()).reports);
      setError(null);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleExport(report: ReportSummary) {
    const key = `${report.plant}-${report.period}`;
    setExporting(key);
    setError(null);
    try {
      await exportReportExcel(report.plant, report.period);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setExporting(null);
    }
  }

  return (
    <section className="stack">
      <div className="toolbar">
        <span className="toolbar-spacer" />
        <button type="button" className="button button-small" onClick={() => void load()} disabled={loading}>
          {loading ? 'Đang tải…' : 'Tải lại'}
        </button>
      </div>
      <ErrorNote message={error} />
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Plant · kỳ</th>
                <th>Tổng dòng</th>
                <th>Đang hiệu lực</th>
                <th>Đánh dấu xoá</th>
                <th>Ghi gần nhất</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {reports.map((report) => {
                const key = `${report.plant}-${report.period}`;
                return (
                  <tr key={key}>
                    <td className="mono">
                      {report.plant} · {formatPeriod(report.period)}
                    </td>
                    <td>{report.rows}</td>
                    <td>
                      <Badge tone="good">{report.active_rows}</Badge>
                    </td>
                    <td>
                      {report.deleted_rows > 0 ? <Badge tone="warn">{report.deleted_rows}</Badge> : '0'}
                    </td>
                    <td className="nowrap">{report.last_received_at ? formatDateTime(report.last_received_at) : '—'}</td>
                    <td className="actions">
                      <button
                        type="button"
                        className="button button-primary button-small"
                        disabled={exporting !== null}
                        onClick={() => void handleExport(report)}
                      >
                        {exporting === key ? 'Đang xuất…' : 'Xuất Excel (.xlsx)'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {reports.length === 0 && <p className="empty">{loading ? 'Đang tải…' : 'Chưa có dữ liệu kiểm kê nào.'}</p>}
        </div>
    </section>
  );
}
