import { useState } from 'react';
import { Badge, ErrorNote, Modal } from './ui';
import { type AuditEntry, type TransactionTrace, type SyncDevice, type SessionInfo, getTransactionTrace, listSessions } from '../lib/api';
import { describeError, WRITE_FAILURE_LABEL, formatDateTime } from '../lib/messages';

const labels: Record<string, string> = {
  transaction_id: 'Mã giao dịch', document: 'Chứng từ', department_code: 'Mã bộ phận',
  department_name: 'Tên bộ phận', asset_code: 'Mã tài sản', asset_name: 'Tên tài sản',
  unit: 'Đơn vị tính', book_quantity: 'SL sổ sách', counted_quantity: 'SL kiểm kê',
  status: 'Trạng thái', note: 'Ghi chú', performed_date: 'Ngày thực hiện',
  performed_time: 'Giờ thực hiện', device: 'Máy gửi', record: 'Dòng kiểm kê',
};

function explain(field: string, reason: string) {
  if (reason.includes('must not start')) return 'Không được bắt đầu bằng =, +, - hoặc @.';
  if (reason.includes('undefined')) return 'Thiếu trường bắt buộc.';
  if (reason.includes('expected string')) return 'Giá trị phải là văn bản.';
  if (field === 'counted_quantity') return 'Phải là số nguyên từ -1.000.000 đến 1.000.000.';
  if (field === 'book_quantity') return 'Phải là số từ 0 đến 1.000.000.000.';
  if (field === 'status') return 'Cần mã 2 chữ số, dấu “ - ” và tên từ 1 đến 60 ký tự.';
  if (field === 'transaction_id' && !reason.startsWith('Trùng')) return 'Cần mã máy hợp lệ, thời điểm 14 chữ số và số thứ tự 6 chữ số, ngăn bằng dấu gạch ngang.';
  if (field === 'performed_date') return 'Ngày phải có dạng DD/MM/YYYY.';
  if (field === 'performed_time') return 'Giờ phải có dạng HH:mm:ss.';
  if (reason.includes('Too small')) return 'Không được để trống.';
  if (reason.includes('Too big')) return 'Vượt độ dài tối đa cho phép.';
  return reason;
}

export function SessionComparison({ device }: { device: SyncDevice }) {
  const [sessions, setSessions] = useState<SessionInfo[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function compare() {
    if (sessions) { setSessions(undefined); return; }
    setBusy(true);
    setError(null);
    try {
      const active = await listSessions(device.user_id);
      setSessions(active.filter(s => s.device_name === device.device_name));
    } catch (e) { setError(describeError(e)); }
    finally { setBusy(false); }
  }
  return <div>
    <button type="button" className="button button-small" disabled={busy} onClick={compare}>
      {busy ? 'Đang tải…' : sessions ? 'Thu gọn' : 'Đối chiếu phiên'}
    </button>
    <ErrorNote message={error} />
    {sessions && <SessionRows sessions={sessions} selected={device.id} />}
  </div>;
}

export function SessionRows({ sessions, selected }: { sessions: SessionInfo[]; selected: string }) {
  return <div>
    <p className="muted">Các phiên còn hiệu lực có cùng tên thiết bị có thể thuộc những máy khác nhau.</p>
    {sessions.length === 0 && <p>Không còn phiên phù hợp.</p>}
    {sessions.map(s => <p key={s.id}>
      <strong>{s.id === selected ? 'Phiên trong bảng' : 'Phiên khác'}</strong> · Đăng nhập {formatDateTime(s.created_at)}<br />
      {s.pending_rows == null || !s.pending_reported_at ? 'Chưa báo số dòng' :
        `${s.pending_rows} dòng chưa gửi lúc ${formatDateTime(s.pending_reported_at)}`}
    </p>)}
  </div>;
}

export function DeviceReport({ device }: { device: SyncDevice }) {
  if (!device.report_id || !device.report_at || device.rejected == null) return <div className="muted">
    Chỉ có số lượng, chưa xác định được dòng lỗi.
    <br />Mở app từ 2.4.2 trên máy có mạng bằng tài khoản {device.identifier}, sau đó bấm Tải lại.
  </div>;
  return <>
    <div>{device.pending_rows - device.rejected} chờ gửi · {device.rejected} bị từ chối</div>
    <small className="muted">Chi tiết lúc {formatDateTime(device.report_at)}</small>
    <Transactions key={device.report_id} entry={{
      id: device.report_id, actor_identifier: device.identifier, created_at: device.report_at,
      action: 'inventory.queue_report', detail: { has_trace: true, rows: device.pending_rows },
    }} />
  </>;
}

export function Transactions({ entry }: { entry: Pick<AuditEntry, 'id' | 'actor_identifier' | 'created_at' | 'action' | 'detail'> }) {
  const [open, setOpen] = useState(false);
  const [trace, setTrace] = useState<TransactionTrace>();
  const [error, setError] = useState<string | null>(null);
  if (!entry.detail?.has_trace) return entry.action === 'inventory.write_failed'
    ? <div className="muted">Log cũ chưa lưu dữ liệu gửi.</div> : null;
  const code = String(entry.detail.code ?? '');
  const snapshot = entry.action === 'inventory.queue_report';
  async function show() {
    setOpen(true);
    setError(null);
    if (!trace) {
      try { setTrace(await getTransactionTrace(entry.id)); }
      catch (e) { setError(describeError(e)); }
    }
  }
  return <div>
    <button className="button button-small" type="button" onClick={show}>{snapshot ? 'Xem dòng trên máy' : 'Xem giao dịch'}</button>
    {open && <Modal wide title={`Giao dịch · ${entry.actor_identifier ?? '—'} · ${formatDateTime(entry.created_at)}`} onClose={() => setOpen(false)}>
      <div className="modal-body" style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>
        <ErrorNote message={error} />
        {!trace && !error && 'Đang tải…'}
        {snapshot ? <p>Trạng thái do máy báo. Các trường sai được kiểm tra lại theo quy tắc tại thời điểm nhận báo cáo.
          {Number(entry.detail.rows) > 50 && ' Chỉ hiển thị 50 dòng, ưu tiên dòng bị từ chối.'}</p>
        : <div>Plant {String(entry.detail.plant)} · Kỳ {String(entry.detail.period)} · HTTP {String(entry.detail.status)}
          {code && <strong> · {WRITE_FAILURE_LABEL[code] ?? code} ({code})</strong>}
        </div>}
        {trace && <TransactionRows trace={trace} />}
      </div>
    </Modal>}
  </div>;
}

export function TransactionRows({ trace }: { trace: TransactionTrace }) {
  return <>
  {trace.issues.map((issue, i) => <ErrorNote key={i} message={issue.field + ' · ' + issue.reason} />)}
  {trace.records.map(({ values, issues, result, plant, period, error }, i) => (
    <details key={i} open={issues.length > 0 || trace.records.length === 1 || result === 'device_rejected'}>
      <summary style={{ cursor: 'pointer' }}>
        <Badge tone={issues.length || error ? 'bad' : result === 'rejected' || result === 'pending' ? 'warn' : 'good'}>
          {result === 'pending' ? 'Chờ gửi' : result === 'device_rejected' ? 'Đã bị từ chối' :
            result === 'written' ? 'Đã nhận' : result === 'duplicate' ? 'Đã có' : issues.length ? 'Sai dữ liệu' : 'Lô bị từ chối'}
        </Badge> {i + 1}. {String(values.transaction_id ?? 'Thiếu mã')} · {String(values.asset_code ?? '—')} · {String(values.device ?? '—')}
      </summary>
      {plant && <p>Plant {plant} · Kỳ {period}</p>}
      {error && <p>Lỗi lưu trên máy · {WRITE_FAILURE_LABEL[error] ?? error} ({error})</p>}
      {error && !issues.length && <p>Kiểm tra lại chưa xác định được trường sai.</p>}
      {issues.map(({ field, reason }, j) => <div key={j}>
        <ErrorNote message={`${labels[field] ?? field} (${field}) · ${explain(field, reason)}`} />
        <div>Giá trị máy gửi · <code style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(values[field]) ?? 'Không gửi'}</code></div>
        <small>Thông báo gốc · {reason}</small>
      </div>)}
      {!issues.length && result === 'rejected' && <p>Máy chủ từ chối cả lô. Không có lỗi riêng cho dòng này trong lần gửi này.</p>}
      <table className="table" style={{ tableLayout: 'fixed', width: '100%' }}>
        <thead><tr><th>Trường</th><th>Giá trị máy gửi</th></tr></thead>
        <tbody>{Object.entries(labels).filter(([key]) => key !== 'record').map(([key, label]) =>
          <tr key={key}>
            <td>{issues.some(issue => issue.field === key) && <Badge tone="bad">Lỗi</Badge>} {label} <small>({key})</small></td>
            <td className="mono" style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(values[key]) ?? 'Không gửi'}</td>
          </tr>)}</tbody>
      </table>
    </details>
  ))}
  </>;
}
