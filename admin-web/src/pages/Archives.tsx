import { useCallback, useEffect, useState } from 'react';
import { Badge, ErrorNote, Modal } from '../components/ui';
import { type ArchivedEntry, listArchives, restoreEntry } from '../lib/api';
import { describeError, formatDateTime } from '../lib/messages';

function scope(entry: ArchivedEntry) {
  return `${entry.plant} · ${entry.period.slice(0, 2)}/20${entry.period.slice(2)}`;
}

export function ArchivesPage() {
  const [entries, setEntries] = useState<ArchivedEntry[]>([]);
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState('all');
  const [selected, setSelected] = useState<ArchivedEntry | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setEntries((await listArchives()).entries);
    } catch (e) {
      setEntries([]);
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function restore(entry: ArchivedEntry) {
    setBusy(true);
    setError(null);
    try {
      await restoreEntry(entry);
      setSelected(null);
      setNotice(`Đã khôi phục ${entry.assetCode || 'sổ DataKK'} · ${scope(entry)}.`);
      await load();
    } catch (e) {
      setError(describeError(e));
      setBusy(false);
    }
  }

  const term = filter.trim().toLowerCase();
  const rows = entries.filter(e => (kind === 'all' || kind === (e.index ? 'asset' : 'book')) &&
    [scope(e), e.period, e.assetCode, e.assetName, e.document, e.department, e.markedBy]
      .some(value => value.toLowerCase().includes(term)));

  return (
    <section className="stack">
      <div>
        <h2>Đã đánh dấu xóa</h2>
        <p className="muted">Khôi phục sổ DataKK trước. Tài sản đã đánh dấu xóa riêng vẫn ẩn cho đến khi được khôi phục.</p>
      </div>
      <div className="toolbar">
        <select className="input" aria-label="Loại dữ liệu" value={kind} onChange={e => setKind(e.target.value)}>
          <option value="all">Tất cả ({entries.length})</option>
          <option value="book">Sổ DataKK</option>
          <option value="asset">Tài sản</option>
        </select>
        <input type="search" className="input toolbar-search" aria-label="Tìm dữ liệu đã đánh dấu xóa"
          placeholder="Nhà máy, kỳ, chứng từ, mã hoặc tên tài sản" value={filter} onChange={e => setFilter(e.target.value)} />
        <button className="button" disabled={busy} onClick={() => { setNotice(''); void load(); }}>Tải lại</button>
      </div>
      {notice && <p className="note note-good" role="status">{notice}</p>}
      {!selected && <ErrorNote message={error} />}
      <div className="table-wrap">
        <table className="table">
          <thead><tr>
            <th>Loại</th><th>Nhà máy · Kỳ</th><th>Sổ / Tài sản</th><th>Chứng từ</th>
            <th>Người đánh dấu</th><th>Thời gian</th><th>Thao tác</th>
          </tr></thead>
          <tbody>
            {rows.map(entry => (
              <tr key={`${entry.plant}-${entry.period}-${entry.index}`}>
                <td><Badge tone={entry.index ? 'neutral' : 'accent'}>{entry.index ? 'Tài sản' : 'DataKK'}</Badge></td>
                <td className="nowrap">{scope(entry)}</td>
                <td>{entry.index ? <><strong>{entry.assetCode}</strong> · {entry.assetName}
                  <div className="muted">{entry.department}</div></> : `${entry.count} dòng hiệu lực trước khi ẩn`}</td>
                <td>{entry.document || '—'}</td>
                <td>{entry.markedBy || '—'}</td>
                <td>{entry.markedAt ? formatDateTime(entry.markedAt) : '—'}</td>
                <td className="actions">{entry.index > 0 && entry.bookArchived ? 'Khôi phục sổ trước' :
                  <button className="button button-small" disabled={busy}
                    onClick={() => { setError(null); setNotice(''); setSelected(entry); }}>Khôi phục</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && !error && <p className="empty">{busy ? 'Đang tải…' :
          entries.length ? 'Không có kết quả phù hợp.' : 'Chưa có sổ hoặc tài sản nào được đánh dấu xóa.'}</p>}
      </div>
      {selected && (
        <Modal title={selected.index ? 'Khôi phục tài sản' : 'Khôi phục sổ DataKK'}
          busy={busy} onClose={() => { setSelected(null); setError(null); }}>
          <div className="modal-body">
            <strong>{scope(selected)}</strong>
            <p>{selected.index ? `${selected.assetCode} · ${selected.assetName} · Chứng từ ${selected.document}`
              : `Sổ sẽ hiển thị lại với ${selected.count} dòng hiệu lực. Các dòng đã đánh dấu riêng vẫn ẩn.`}</p>
            <ErrorNote message={error} />
          </div>
          <div className="modal-footer">
            <button className="button" disabled={busy} onClick={() => { setSelected(null); setError(null); }}>Hủy</button>
            <button className="button button-primary" disabled={busy} onClick={() => void restore(selected)}>
              {busy ? 'Đang lưu…' : 'Xác nhận khôi phục'}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
