import { Building2 } from 'lucide-react';
import type { DistributionRow } from '../lib/assets';

export function DepartmentsPage({
  departments,
  onSelectDept,
}: {
  departments: DistributionRow[];
  onSelectDept: (deptCode: string) => void;
}) {
  return (
    <section className="page">
      <header className="page-head">
        <div>
          <h1>Bộ phận sử dụng</h1>
          <p>Tiến độ kiểm kê theo từng bộ phận trong kỳ đang chọn.</p>
        </div>
      </header>

      <div className="surface">
        {departments.length === 0 ? (
          <div className="empty">
            <span className="empty-icon">
              <Building2 size={20} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <strong>Chưa có dữ liệu bộ phận</strong>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Mã BP</th>
                  <th>Tên bộ phận</th>
                  <th>Đã kiểm kê</th>
                  <th>Tổng TS</th>
                  <th>Tiến độ</th>
                </tr>
              </thead>
              <tbody>
                {departments.map((d) => {
                  const pct = d.count > 0 ? Math.round((d.counted / d.count) * 100) : 0;
                  return (
                    <tr
                      key={d.key}
                      className="row-link"
                      onClick={() => onSelectDept(d.key)}
                    >
                      <td className="mono">{d.key}</td>
                      <td>
                        <span className="cell-title">{d.label}</span>
                      </td>
                      <td className="num">{d.counted}</td>
                      <td className="num">{d.count}</td>
                      <td>
                        <span className="progress-inline">
                          <span className="progress-track">
                            <span className="progress-fill" style={{ width: `${pct}%`, display: 'block' }} />
                          </span>
                          <span className="num">{pct}%</span>
                        </span>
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
