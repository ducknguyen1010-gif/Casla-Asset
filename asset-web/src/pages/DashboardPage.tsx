import { ChevronRight, ClipboardList, Download, PackageSearch } from 'lucide-react';
import { useState } from 'react';
import { type DashboardStats, type InventoryState, formatNumber, formatPeriod } from '../lib/assets';

export function DashboardPage({
  scopeTitle,
  isMultiScope = false,
  stats,
  onOpenAssets,
  onOpenExport,
  onSelectAssetByCode,
}: {
  scopeTitle: string;
  isMultiScope?: boolean;
  stats: DashboardStats;
  onOpenAssets: (filter?: { state?: InventoryState | 'ALL'; semantic?: string; dept?: string; doc?: string }) => void;
  onOpenExport?: () => void;
  onSelectAssetByCode: (assetCode: string, document: string, plant?: string) => void;
}) {
  const [groupBy, setGroupBy] = useState<'department' | 'document'>('department');
  const distribution = groupBy === 'department' ? stats.byDepartment : stats.byDocument;
  const maxCount = Math.max(...distribution.map((row) => row.count), 1);
  const ring = 2 * Math.PI * 42;

  const attention = [
    {
      count: stats.uncountedAssets,
      status: 'IN_USE',
      title: 'Chưa kiểm kê',
      help: 'Tài sản trên sổ sách chưa có lượt quét nào trong kỳ.',
      onClick: () => onOpenAssets({ state: 'UNCOUNTED' }),
    },
    {
      count: stats.diffAssets,
      status: 'MAINTENANCE',
      title: 'Chênh lệch số lượng',
      help: 'SL kiểm kê khác SL sổ sách cần đối chiếu.',
      onClick: () => onOpenAssets({ state: 'DIFF' }),
    },
    {
      count: stats.extraAssets,
      status: 'LOST',
      title: 'Tài sản ngoài chứng từ',
      help: 'Được quét thực tế nhưng không có trong dữ liệu kiểm kê.',
      onClick: () => onOpenAssets({ state: 'EXTRA' }),
    },
    {
      count: stats.issueAssets,
      status: 'DISPOSED',
      title: 'Hỏng hoặc thất lạc',
      help: 'Tài sản có trạng thái cần xử lý hoặc bảo trì.',
      onClick: () => onOpenAssets({ state: 'ALL', semantic: 'MAINTENANCE' }),
    },
  ].filter((item) => item.count > 0);

  return (
    <section className="page">
      <header className="page-head">
        <div>
          <h1>Tổng quan kiểm kê</h1>
          <p>{scopeTitle}</p>
        </div>
        <div className="page-actions">
          {onOpenExport && <button type="button" className="btn" onClick={onOpenExport}>
            <Download size={16} aria-hidden="true" />
            Xuất báo cáo
          </button>}
          <button type="button" className="btn btn-primary" onClick={() => onOpenAssets({ state: 'ALL' })}>
            <PackageSearch size={16} aria-hidden="true" />
            Xem danh sách tài sản
          </button>
        </div>
      </header>

      <div className="surface overview">
        <section aria-labelledby="overview-total">
          <span className="overview-label" id="overview-total">
            Tổng tài sản sổ sách
          </span>
          <div className="overview-figures">
            <div>
              <strong className="num">{formatNumber(stats.totalBookAssets)}</strong>
              <small>mã tài sản</small>
            </div>
            <div>
              <strong className="num overview-value">{formatNumber(stats.totalBookQuantity)}</strong>
              <small>tổng SL sổ sách</small>
            </div>
          </div>

          <div className="stack-bar" role="img" aria-label="Tỷ lệ trạng thái kiểm kê">
            {stats.stateBreakdown
              .filter((row) => row.count > 0)
              .map((row) => (
                <i
                  key={row.state}
                  data-status={row.semantic}
                  style={{ flexGrow: row.count }}
                  title={`${row.label}: ${row.count}`}
                />
              ))}
          </div>

          <div className="legend">
            {stats.stateBreakdown.map((row) => (
              <button
                key={row.state}
                type="button"
                onClick={() => onOpenAssets({ state: row.state })}
              >
                <span className="status" data-status={row.semantic}>
                  {row.label}
                </span>
                <b className="num">{formatNumber(row.count)}</b>
              </button>
            ))}
          </div>
        </section>

        <section className="utilization" aria-labelledby="overview-progress">
          <span className="overview-label" id="overview-progress">
            Tiến độ kiểm kê
          </span>
          <div className="gauge">
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <circle cx="50" cy="50" r="42" fill="none" stroke="var(--surface-3)" strokeWidth="12" />
              <circle
                cx="50"
                cy="50"
                r="42"
                fill="none"
                stroke="var(--use)"
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={`${(ring * stats.progressPercent) / 100} ${ring}`}
                transform="rotate(-90 50 50)"
              />
            </svg>
            <div>
              <strong className="num">{stats.progressPercent}%</strong>
              <p>
                {formatNumber(stats.countedAssets)} / {formatNumber(stats.totalBookAssets)} tài sản
              </p>
            </div>
          </div>
          <div className="mini-stats">
            <div>
              <b className="num">{formatNumber(stats.uncountedAssets)}</b>
              <span>Chưa kiểm kê</span>
            </div>
            <div>
              <b className="num">
                {stats.departmentCount} / {stats.documentCount}
              </b>
              <span>Bộ phận / Chứng từ</span>
            </div>
          </div>
        </section>
      </div>

      <div className="two-col">
        <section className="surface" aria-labelledby="attention-title">
          <div className="surface-head">
            <h2 id="attention-title">Cần chú ý</h2>
            <span>{attention.length} mục</span>
          </div>
          {attention.length > 0 ? (
            <div className="attention">
              {attention.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  data-status={item.status}
                  onClick={item.onClick}
                >
                  <span className="attention-count num">{formatNumber(item.count)}</span>
                  <span className="attention-copy">
                    <strong>{item.title}</strong>
                    <span>{item.help}</span>
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : (
            <p className="attention-clear">Không có tài sản nào cần xử lý thêm trong kỳ này.</p>
          )}
        </section>

        <section className="surface" aria-labelledby="activity-title">
          <div className="surface-head">
            <h2 id="activity-title">Hoạt động kiểm kê gần đây</h2>
          </div>
          {stats.recentScans.length > 0 ? (
            <ul className="feed">
              {stats.recentScans.map((scan, idx) => (
                <li
                  key={scan.transactionId || `${scan.plant ?? ''}-${scan.period ?? ''}-${scan.stt}-${idx}`}
                  className="is-clickable"
                  onClick={() => onSelectAssetByCode(scan.assetCode, scan.document, scan.plant)}
                >
                  <span className="feed-icon" data-status={scan.deleted ? 'DISPOSED' : 'IN_USE'}>
                    <ClipboardList size={15} aria-hidden="true" />
                  </span>
                  <p>
                    <b>{scan.taker || 'Không rõ'}</b> ghi nhận <span className="tag">{scan.assetCode}</span>{' '}
                    {scan.assetName || ''} (SL {formatNumber(scan.countedQuantity)}
                    {scan.deleted ? ', đã xoá' : ''})
                    {isMultiScope && (scan.plant || scan.period) ? (
                      <span className="feed-scope">
                        {' '}
                        {[scan.plant, scan.period ? formatPeriod(scan.period) : ''].filter(Boolean).join(' · ')}
                      </span>
                    ) : null}
                  </p>
                  <time>{scan.performedAt || scan.syncedAt}</time>
                </li>
              ))}
            </ul>
          ) : (
            <p className="attention-clear">Chưa có lượt quét kiểm kê nào.</p>
          )}
        </section>
      </div>

      <section className="surface" aria-labelledby="distribution-title">
        <div className="surface-head">
          <h2 id="distribution-title">Phân bổ tài sản</h2>
          <nav className="seg" aria-label="Phân bổ theo">
            <button
              type="button"
              aria-current={groupBy === 'department' ? 'true' : undefined}
              onClick={() => setGroupBy('department')}
            >
              Theo bộ phận
            </button>
            <button
              type="button"
              aria-current={groupBy === 'document' ? 'true' : undefined}
              onClick={() => setGroupBy('document')}
            >
              Theo chứng từ
            </button>
          </nav>
        </div>
        {distribution.length > 0 ? (
          <div className="dist">
            {distribution.slice(0, 12).map((row) => (
              <button
                type="button"
                className="dist-row is-clickable"
                key={row.key}
                onClick={() =>
                  onOpenAssets(groupBy === 'department' ? { dept: row.key } : { doc: row.key })
                }
              >
                <span title={row.label}>{row.label}</span>
                <i style={{ width: `${Math.max((row.count / maxCount) * 100, 1)}%` }} />
                <b className="num">
                  {row.counted}/{row.count}
                </b>
              </button>
            ))}
          </div>
        ) : (
          <p className="attention-clear">Chưa có dữ liệu.</p>
        )}
      </section>
    </section>
  );
}
