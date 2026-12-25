import { type ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Badge, ErrorNote, Field } from '../components/ui';
import {
  type InventoryBookSummary,
  type MasterPlant,
  type ReportSummary,
  archiveBook,
  exportReportExcel,
  getMasterData,
  listBooks,
  listReports,
  uploadBook,
} from '../lib/api';
import { type ParsedBook, parseBookFile } from '../lib/bookFile';
import { describeError, formatDateTime } from '../lib/messages';

const formatPeriod = (period: string) => `${period.slice(0, 2)}/20${period.slice(2)}`;

function currentPeriodCode(): string {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  return `${mm}${yy}`;
}

export function InventoryDataPage() {
  const [books, setBooks] = useState<InventoryBookSummary[]>([]);
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [plants, setPlants] = useState<MasterPlant[]>([]);
  const [plant, setPlant] = useState('');
  const [period, setPeriod] = useState(currentPeriodCode());
  const [file, setFile] = useState<{ name: string; parsed: ParsedBook } | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [bookRes, reportRes, masterRes] = await Promise.all([listBooks(), listReports(), getMasterData()]);
      setBooks(bookRes.books);
      setReports(reportRes.reports);
      const list = masterRes.plants ?? [];
      setPlants(list);
      setPlant((prev) => prev || list[0]?.plant || '');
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

  async function onChooseFile(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    if (!chosen) return;
    setReading(true);
    setError(null);
    setNotice(null);
    setFile(null);
    try {
      const parsed = await parseBookFile(chosen);
      setFile({ name: chosen.name, parsed });
    } finally {
      setReading(false);
    }
  }

  function clearFile() {
    setFile(null);
    if (picker.current) picker.current.value = '';
  }

  async function handleUpload() {
    const cleanPlant = plant.trim().toUpperCase();
    const cleanPeriod = period.trim();
    if (!/^[0-9A-Z]{4}$/.test(cleanPlant)) {
      setError('Mã plant phải gồm đúng 4 ký tự chữ in hoa hoặc số (vd: 6711).');
      return;
    }
    if (!/^(0[1-9]|1[0-2])[0-9]{2}$/.test(cleanPeriod)) {
      setError('Kỳ kiểm kê phải theo định dạng MMYY (vd: 1226 cho tháng 12/2026).');
      return;
    }
    if (!file || file.parsed.fileError || file.parsed.errors.length > 0) return;

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await uploadBook(cleanPlant, cleanPeriod, file.parsed.values);
      setNotice(`Đã lưu dữ liệu DataKK cho ${res.plant} kỳ ${formatPeriod(res.period)} (${res.row_count} dòng tài sản) vào Supabase.`);
      clearFile();
      await load();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setSaving(false);
    }
  }

  async function handleArchiveBook(book: InventoryBookSummary) {
    if (!window.confirm(`Đánh dấu xóa sổ DataKK ${book.plant} kỳ ${formatPeriod(book.period)}? Sổ sẽ ẩn khỏi Portal. Có thể khôi phục trong tab Đã đánh dấu xóa.`)) return;
    const key = `${book.plant}-${book.period}`;
    setDeleting(key);
    setError(null);
    setNotice(null);
    try {
      await archiveBook(book);
      setNotice(`Đã đánh dấu xóa DataKK ${book.plant} · ${formatPeriod(book.period)}.`);
      await load();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setDeleting(null);
    }
  }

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

  const parsed = file?.parsed ?? null;
  const canSave = parsed !== null && !parsed.fileError && parsed.errors.length === 0 && !saving;

  return (
    <section className="stack">
      <div className="toolbar">
        <strong>Dữ liệu kiểm kê (Supabase) &amp; Xuất Excel</strong>
        <span className="toolbar-spacer" />
        <button type="button" className="button button-small" onClick={() => void load()} disabled={loading}>
          {loading ? 'Đang tải…' : 'Tải lại'}
        </button>
      </div>

      <ErrorNote message={error} />
      {notice && <p className="note note-good">{notice}</p>}

      <div className="panel stack">
        <h2>Tải lên dữ liệu sổ sách (DataKK)</h2>
        <p className="muted">
          Dữ liệu được lưu trực tiếp trong Supabase (không cần OneDrive). Chọn Plant, Kỳ (MMYY) và file Excel (.xlsx) có
          sheet <strong>DataKK</strong> (hoặc sheet đầu tiên đúng cấu trúc).
          Khi nhập lại, giữ đủ các dòng đang sử dụng và bỏ các dòng đã đánh dấu xóa.
        </p>
        <div className="row">
          <Field label="Mã Plant">
            {plants.length > 0 ? (
              <select className="input" value={plant} onChange={(event) => setPlant(event.target.value)}>
                {plants.map((p) => (
                  <option key={p.plant} value={p.plant}>
                    {p.plant} — {p.plant_name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input mono"
                value={plant}
                onChange={(event) => setPlant(event.target.value.toUpperCase())}
                placeholder="6711"
                maxLength={4}
              />
            )}
          </Field>
          <Field label="Kỳ (MMYY)">
            <input
              className="input mono"
              value={period}
              onChange={(event) => setPeriod(event.target.value.trim())}
              placeholder="1226"
              maxLength={4}
            />
          </Field>
          <Field label="File DataKK (.xlsx)">
            <input
              ref={picker}
              type="file"
              accept=".xlsx"
              onChange={onChooseFile}
              onClick={(event) => {
                event.currentTarget.value = '';
              }}
              disabled={reading || saving}
            />
          </Field>
        </div>

        <ErrorNote message={parsed?.fileError ?? null} />
        {file && parsed && !parsed.fileError && (
          <div className="stack">
            <p className="badges">
              <Badge tone="neutral">{file.name}</Badge>
              <Badge tone="good">{parsed.rowCount} dòng tài sản</Badge>
              {parsed.errors.length > 0 && <Badge tone="bad">{parsed.errors.length} lỗi</Badge>}
            </p>
            {parsed.errors.length > 0 && (
              <div className="note note-error">
                <ul>
                  {parsed.errors.slice(0, 20).map((err) => (
                    <li key={err}>{err}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    {(parsed.values[0] ?? []).slice(0, 9).map((h, i) => (
                      <th key={i}>{String(h || `Cột ${i + 1}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {parsed.values.slice(1, 11).map((row, idx) => (
                    <tr key={idx}>
                      {Array.from({ length: Math.min(9, parsed.values[0]?.length ?? 9) }, (_, col) => (
                        <td key={col}>{String(row[col] ?? '')}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {parsed.rowCount > 10 && <p className="muted">Hiển thị 10 dòng đầu tiên…</p>}
            <div className="row row-end">
              <button type="button" className="button" onClick={clearFile} disabled={saving}>
                Bỏ file
              </button>
              <button type="button" className="button button-primary" disabled={!canSave} onClick={() => void handleUpload()}>
                {saving ? 'Đang lưu…' : 'Lưu vào Supabase'}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="panel stack">
        <h2>Biên bản kiểm kê &amp; Xuất Excel</h2>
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
      </div>

      <div className="panel stack">
        <h2>Danh sách DataKK đã tải lên</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Plant · kỳ</th>
                <th>Số dòng tài sản</th>
                <th>Cập nhật lúc</th>
                <th>Người tải</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {books.map((book) => {
                const key = `${book.plant}-${book.period}`;
                return (
                  <tr key={key}>
                    <td className="mono">
                      {book.plant} · {formatPeriod(book.period)}
                    </td>
                    <td>{book.row_count}</td>
                    <td className="nowrap">{formatDateTime(book.updated_at)}</td>
                    <td className="mono">{book.updated_by ?? '—'}</td>
                    <td className="actions">
                      <button
                        type="button"
                        className="button button-small button-danger-quiet"
                        disabled={deleting !== null}
                        onClick={() => void handleArchiveBook(book)}
                      >
                        {deleting === key ? 'Đang lưu…' : 'Đánh dấu xóa'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {books.length === 0 && <p className="empty">{loading ? 'Đang tải…' : 'Chưa tải file DataKK nào.'}</p>}
        </div>
      </div>
    </section>
  );
}
