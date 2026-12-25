import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DeviceReport, SessionRows, TransactionRows } from './Transactions';

it('keeps old TC22 counts separate from a new login with no report', () => {
  const base = { client_type: 'mobile' as const, device_name: 'TC22', last_seen_at: 5000,
    expires_at: 8000, revoked_at: null, active: true, current: false };
  const html = renderToStaticMarkup(<SessionRows selected="old" sessions={[
    { ...base, id: 'new', created_at: 4000, pending_rows: null, pending_reported_at: null },
    { ...base, id: 'old', created_at: 1000, pending_rows: 2, pending_reported_at: 2000 },
  ]} />);
  expect(html).toMatch(/Phiên khác.*Chưa báo số dòng.*Phiên trong bảng.*2 dòng chưa gửi/);
  expect(html).not.toContain('0 dòng chưa gửi');
});

it('does not infer two errors from a count-only report and exposes a linked snapshot when available', () => {
  const device = { id: 'session', user_id: 'user', identifier: 'NV001', name: 'Test', device_name: 'TC22',
    pending_rows: 2, last_seen_at: 1000, pending_reported_at: 1000 };
  const old = renderToStaticMarkup(<DeviceReport device={device} />);
  expect(old).toContain('chưa xác định được dòng lỗi');
  expect(old).not.toContain('Xem dòng trên máy');
  const latest = renderToStaticMarkup(<DeviceReport device={{ ...device, report_id: 2, report_at: 1000, rejected: 1 }} />);
  expect(latest).toContain('1 chờ gửi · 1 bị từ chối');
  expect(latest).toContain('Xem dòng trên máy');
});

it('distinguishes saved rejections from pending rows and labels rechecked fields', () => {
  const html = renderToStaticMarkup(<TransactionRows trace={{ issues: [], records: [
    { result: 'device_rejected', plant: '6731', period: '1226', error: 'invalid_request',
      values: { asset_code: 'A1', counted_quantity: 1.5 }, issues: [{ field: 'counted_quantity', reason: 'expected int' }] },
    { result: 'pending', values: { asset_code: 'A2' }, issues: [] },
  ] }} />);
  for (const text of ['Đã bị từ chối', 'Chờ gửi', 'invalid_request', '6731', 'SL kiểm kê', '1.5', 'A2']) {
    expect(html).toContain(text);
  }
  expect(html).not.toContain('Lô bị từ chối');
  expect(html).toMatch(/Giá trị máy gửi · <code[^>]*>1\.5<\/code>/);
});

it('separates batch rejection from a field error and escapes the submitted text', () => {
  const html = renderToStaticMarkup(<TransactionRows trace={{ issues: [], records: [
    { values: { transaction_id: 'A', device: 'TC22' }, issues: [], result: 'rejected' },
    { values: { transaction_id: 'B', note: '=1<script>' }, issues: [
      { field: 'note', reason: 'must not start with =, +, - or @' },
    ], result: 'rejected' },
  ] }} />);
  expect(html).toContain('Không có lỗi riêng');
  expect(html).toContain('Ghi chú (note)');
  expect(html).toContain('Không được bắt đầu');
  expect(html).toContain('=1&lt;script&gt;');
  expect(html).toContain('TC22');
  expect(html.match(/<details open/g)).toHaveLength(1);
});
