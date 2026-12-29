import { DeviceReport, SessionComparison, Transactions } from '../components/Transactions';
import { useCallback, useEffect, useState } from 'react';
import { Badge, ErrorNote } from '../components/ui';
import {
  type AuditEntry,
  type SyncHealth,
  getSyncHealth,
  listAudit,
} from '../lib/api';
import { WRITE_FAILURE_LABEL, describeError, formatAge, formatDateTime } from '../lib/messages';

const STALE_MS = 24 * 60 * 60_000;
const formatPeriod = (period: string) => `${period.slice(0, 2)}/20${period.slice(2)}`;

export function SyncPage({ view }: { view: 'devices' | 'failures' }) {
  const [health, setHealth] = useState<SyncHealth | null>(null);
  const [failures, setFailures] = useState<AuditEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [devices, audit] = await Promise.all([
        getSyncHealth(),
        listAudit({ action: 'inventory.write_failed', limit: 50 }),
      ]);
      setHealth(devices);
      setFailures(audit.entries);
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

  const devices = health?.devices ?? [];
  const now = health?.now ?? Date.now();
  const waiting = devices.reduce((sum, device) => sum + device.pending_rows, 0);

  return (
    <section className="stack">
      <div className="toolbar">
        <strong>
          {health === null || view === 'failures'
            ? ''
            : devices.length === 0
              ? 'Không máy nào còn dòng chờ đồng bộ'
              : `${waiting} dòng chưa gửi theo báo cáo của ${devices.length} phiên`}
        </strong>
        <span className="toolbar-spacer" />
        <button type="button" className="button button-small" onClick={() => void load()} disabled={loading}>
          {loading ? 'Đang tải…' : 'Tải lại'}
        </button>
      </div>
      <ErrorNote message={error} />

      {view === 'devices' && <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Người dùng</th>
              <th>Thiết bị</th>
              <th>Chưa gửi</th>
              <th>Chi tiết gần nhất</th>
              <th>Báo lúc</th>
              <th>Hoạt động gần nhất</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((device) => (
              <tr key={device.id}>
                <td>
                  <span className="mono">{device.identifier}</span> · {device.name}
                </td>
                <td>
                  {device.device_name}
                  <SessionComparison key={now} device={device} />
                </td>
                <td>
                  <Badge tone={now - device.last_seen_at > STALE_MS ? 'bad' : 'warn'}>{device.pending_rows}</Badge>
                </td>
                <td>
                  <DeviceReport device={device} />
                </td>
                <td className="nowrap">{formatDateTime(device.pending_reported_at)}</td>
                <td className="nowrap">
                  {formatAge(now - device.last_seen_at)}
                  {now - device.last_seen_at > STALE_MS && ' · lâu chưa mở app'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {devices.length === 0 && <p className="empty">{loading ? 'Đang tải…' : health === null ? 'Chưa tải được.' : 'Không có máy nào.'}</p>}
      </div>}

      {view === 'failures' && <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Thời gian</th>
              <th>Người dùng</th>
              <th>Plant · kỳ</th>
              <th>Lỗi</th>
              <th>Số dòng</th>
            </tr>
          </thead>
          <tbody>
            {failures.map((entry) => {
              const code = typeof entry.detail?.code === 'string' ? entry.detail.code : '';
              return (
                <tr key={entry.id}>
                  <td className="nowrap">{formatDateTime(entry.created_at)}</td>
                  <td className="mono">{entry.actor_identifier ?? '—'}</td>
                  <td className="mono">
                    {String(entry.detail?.plant ?? '—')} · {String(entry.detail?.period ?? '—')}
                  </td>
                  <td>
                    {WRITE_FAILURE_LABEL[code] ?? code} <span className="muted mono">({code})</span>
                    <Transactions entry={entry} />
                  </td>
                  <td>{typeof entry.detail?.rows === 'number' ? entry.detail.rows : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {failures.length === 0 && <p className="empty">{loading ? 'Đang tải…' : health === null ? 'Chưa tải được.' : 'Chưa có lô nào lỗi.'}</p>}
      </div>}
    </section>
  );
}
