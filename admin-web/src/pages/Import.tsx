import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, ErrorNote } from '../components/ui';
import { IMPORT_BATCH_SIZE, type ImportStatus, type ImportUser, importUsers, listUsers } from '../lib/api';
import { type ImportRow, downloadTextFile, parseImportFile, toCsv } from '../lib/importFile';
import { generateTempPassword } from '../lib/kdf';
import { ROLE_LABEL, describeError } from '../lib/messages';

const PREVIEW_LIMIT = 200;

interface Prepared {
  row: ImportRow;
  password: string;
  generated: boolean;
  user: ImportUser;
}

type RowStatus = ImportStatus | 'skipped_existing' | 'invalid';

interface Job {
  prepared: Prepared[];
  /** Index of the first batch that has not been confirmed by the server. */
  nextBatch: number;
  statuses: Map<number, { status: RowStatus; reason?: string }>;
}

interface Progress {
  phase: 'hashing' | 'uploading' | 'failed' | 'done';
  hashed: number;
  uploaded: number;
  total: number;
  error?: string;
}

const STATUS_LABEL: Record<RowStatus, { text: string; tone: 'good' | 'neutral' | 'warn' | 'bad' }> = {
  created: { text: 'Đã tạo', tone: 'good' },
  updated: { text: 'Đã cập nhật họ tên/vai trò/company code', tone: 'good' },
  unchanged: { text: 'Đã có, không có gì đổi', tone: 'neutral' },
  exists: { text: 'Đã có, bỏ qua', tone: 'neutral' },
  skipped_existing: { text: 'Đã có, bỏ qua', tone: 'neutral' },
  rejected: { text: 'Bị từ chối: quản trị viên cuối cùng', tone: 'bad' },
  invalid: { text: 'Lỗi dữ liệu, không gửi', tone: 'bad' },
};

async function loadExistingIdentifiers(): Promise<Set<string>> {
  const identifiers = new Set<string>();
  for (let offset = 0; ; ) {
    const page = await listUsers({ status: 'all', limit: 200, offset });
    for (const user of page.users) identifiers.add(user.identifier.toLowerCase());
    offset += page.users.length;
    if (page.users.length === 0 || offset >= page.total) return identifiers;
  }
}

const TEMPLATE = toCsv(
  ['identifier', 'name', 'Company Code', 'role', 'password'],
  [
    ['NV001', 'Nguyễn Văn A', '6710', 'user', ''],
    ['NV002', 'Trần Thị B', '*', 'admin', ''],
  ],
  [1],
);

export function ImportPage({ onImported }: { onImported: () => void }) {
  const [file, setFile] = useState<{ name: string; rows: ImportRow[] } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [existing, setExisting] = useState<Set<string> | null>(null);
  const [existingError, setExistingError] = useState<string | null>(null);
  // On by default: a file is usually uploaded again to change company codes or roles.
  const [updateExisting, setUpdateExisting] = useState(true);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const job = useRef<Job | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const running = progress?.phase === 'hashing' || progress?.phase === 'uploading';
  const finished = progress?.phase === 'done';
  const hasUnsavedPasswords =
    finished && !downloaded && [...(job.current?.statuses.values() ?? [])].some((entry) => entry.status === 'created');

  // Leaving now would lose work that cannot be recovered: the temporary passwords exist
  // only in this page's memory.
  useEffect(() => {
    if (!running && !hasUnsavedPasswords) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [running, hasUnsavedPasswords]);

  const rows = file?.rows ?? [];
  const invalidCount = rows.filter((row) => row.errors.length > 0).length;
  const validRows = useMemo(() => rows.filter((row) => row.errors.length === 0), [rows]);
  const existingCount = existing ? validRows.filter((row) => existing.has(row.identifier.toLowerCase())).length : 0;
  const toSend = validRows.filter((row) => updateExisting || !existing?.has(row.identifier.toLowerCase()));

  function reset() {
    setFile(null);
    setFileError(null);
    setExisting(null);
    setExistingError(null);
    setProgress(null);
    setDownloaded(false);
    setOnlyProblems(false);
    job.current = null;
    if (picker.current) picker.current.value = '';
  }

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    if (!chosen) return;
    reset();
    const parsed = await parseImportFile(chosen);
    if (parsed.fileError) return setFileError(parsed.fileError);
    setFile({ name: chosen.name, rows: parsed.rows });
    try {
      setExisting(await loadExistingIdentifiers());
    } catch (failure) {
      setExistingError(describeError(failure));
    }
  }

  async function upload(current: Job, total: number) {
    const batches = Math.ceil(current.prepared.length / IMPORT_BATCH_SIZE);
    try {
      while (current.nextBatch < batches) {
        const slice = current.prepared.slice(
          current.nextBatch * IMPORT_BATCH_SIZE,
          (current.nextBatch + 1) * IMPORT_BATCH_SIZE,
        );
        // Resending a batch is safe: the server recognises rows it already stored.
        const response = await importUsers(
          slice.map((item) => item.user),
          updateExisting,
        );
        response.results.forEach((result, index) => {
          const item = slice[index];
          if (item) current.statuses.set(item.row.line, { status: result.status, reason: result.reason });
        });
        current.nextBatch++;
        setProgress({
          phase: 'uploading',
          hashed: total,
          total,
          uploaded: Math.min(current.nextBatch * IMPORT_BATCH_SIZE, total),
        });
      }
      setProgress({ phase: 'done', hashed: total, uploaded: total, total });
      onImported();
    } catch (failure) {
      setProgress({
        phase: 'failed',
        hashed: total,
        total,
        uploaded: Math.min(current.nextBatch * IMPORT_BATCH_SIZE, total),
        error: describeError(failure),
      });
    }
  }

  async function start() {
    const total = toSend.length;
    const current: Job = { prepared: new Array<Prepared>(total), nextBatch: 0, statuses: new Map() };
    for (const row of rows) {
      if (row.errors.length > 0) current.statuses.set(row.line, { status: 'invalid' });
      else if (!toSend.includes(row)) current.statuses.set(row.line, { status: 'skipped_existing' });
    }
    job.current = current;

    current.prepared = toSend.map((row) => {
      const generated = row.password === '';
      const password = generated ? generateTempPassword() : row.password;
      return {
        row,
        password,
        generated,
        user: {
          identifier: row.identifier,
          name: row.name,
          role: row.role,
          ...(row.companyCode === undefined ? {} : { company_code: row.companyCode }),
          password,
        },
      };
    });

    setProgress({ phase: 'uploading', hashed: total, uploaded: 0, total });
    await upload(current, total);
  }

  function downloadPasswords() {
    const current = job.current;
    if (!current) return;
    const created = current.prepared.filter((item) => current.statuses.get(item.row.line)?.status === 'created');
    downloadTextFile(
      `mat-khau-tam-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv(
        ['identifier', 'name', 'temporary_password'],
        created.map((item) => [item.row.identifier, item.row.name, item.password]),
        [1],
      ),
    );
    setDownloaded(true);
  }

  const summary = useMemo(() => {
    const counts = new Map<RowStatus, number>();
    if (finished && job.current) {
      for (const entry of job.current.statuses.values()) counts.set(entry.status, (counts.get(entry.status) ?? 0) + 1);
    }
    return counts;
    // `progress` changes when the job finishes, which is when the counts become final.
  }, [finished, progress]);

  const shownRows = (onlyProblems ? rows.filter((row) => row.errors.length > 0) : rows).slice(0, PREVIEW_LIMIT);
  const hiddenRows = (onlyProblems ? invalidCount : rows.length) - shownRows.length;
  const createdCount = summary.get('created') ?? 0;

  return (
    <section className="stack">
      <div className="panel stack">
        <h2>Import người dùng từ file</h2>
        <p className="muted">
          Nhận file .csv hoặc .xlsx có dòng đầu là tiêu đề cột: <code>identifier</code>, <code>name</code>,{' '}
          <code>Company Code</code> (mã công ty trong Master Data mà người đó được kiểm kê, ví dụ 6710; <code>*</code> hoặc
          để trống là mọi công ty), <code>role</code> (user hoặc admin, để trống là user), <code>password</code> (để
          trống thì hệ thống tự sinh mật khẩu tạm). Trong Excel, hãy định dạng cột mã định danh là Text để không mất số 0 ở đầu.
        </p>
        <div className="row">
          <input ref={picker} type="file" accept=".csv,.xlsx" onChange={choose} disabled={running} aria-label="Chọn file import" />
          <button type="button" className="link" onClick={() => downloadTextFile('mau-import-nguoi-dung.csv', TEMPLATE)}>
            Tải file mẫu
          </button>
        </div>
        <ErrorNote message={fileError} />
      </div>

      {file && !progress && (
        <div className="panel stack">
          <h2>Xem trước: {file.name}</h2>
          <p>
            {rows.length} dòng · <strong>{validRows.length}</strong> hợp lệ
            {invalidCount > 0 && (
              <>
                {' '}
                · <strong className="text-bad">{invalidCount} lỗi</strong> (sẽ không được gửi)
              </>
            )}
            {existing && existingCount > 0 && <> · {existingCount} mã định danh đã có trong hệ thống</>}
          </p>
          <ErrorNote
            message={existingError && `Chưa kiểm tra được người dùng đã có: ${existingError} Máy chủ vẫn sẽ bỏ qua các mã đã tồn tại.`}
          />
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={updateExisting} onChange={(event) => setUpdateExisting(event.target.checked)} />
              Cập nhật họ tên, vai trò và company code cho người dùng đã có (không bao giờ đổi mật khẩu của họ)
            </label>
            {invalidCount > 0 && (
              <label className="check">
                <input type="checkbox" checked={onlyProblems} onChange={(event) => setOnlyProblems(event.target.checked)} />
                Chỉ hiện dòng lỗi
              </label>
            )}
          </div>
          <PreviewTable rows={shownRows} existing={existing} updateExisting={updateExisting} />
          {hiddenRows > 0 && <p className="muted">…và {hiddenRows} dòng nữa không hiển thị.</p>}
          <div className="row row-end">
            <button type="button" className="button" onClick={reset}>
              Chọn file khác
            </button>
            <button type="button" className="button button-primary" disabled={toSend.length === 0} onClick={start}>
              {toSend.length === 0 ? 'Không có dòng nào để import' : `Import ${toSend.length} người dùng`}
            </button>
          </div>
        </div>
      )}

      {progress && !finished && (
        <div className="panel stack">
          <h2>Đang import</h2>
          <ProgressBar label="Gửi lên máy chủ" value={progress.uploaded} total={progress.total} />
          {progress.phase === 'failed' && (
            <>
              <ErrorNote message={`Gửi bị gián đoạn: ${progress.error}`} />
              <p className="muted">
                Các lô đã gửi xong vẫn được giữ. Bấm thử lại để gửi tiếp phần còn lại; gửi lại không tạo trùng người dùng.
                Đừng đóng trang, vì mật khẩu tạm chỉ nằm trong trang này.
              </p>
              <div className="row row-end">
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => {
                    if (!job.current) return;
                    setProgress({ ...progress, phase: 'uploading', error: undefined });
                    void upload(job.current, progress.total);
                  }}
                >
                  Thử lại
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {finished && job.current && (
        <div className="panel stack">
          <h2>Kết quả import</h2>
          <p className="badges">
            {[...summary.entries()].map(([status, count]) => (
              <Badge key={status} tone={STATUS_LABEL[status].tone}>
                {STATUS_LABEL[status].text}: {count}
              </Badge>
            ))}
          </p>
          {createdCount > 0 && (
            <>
              <p className="note note-warn">
                File mật khẩu tạm chứa mật khẩu của {createdCount} người dùng vừa tạo và chỉ tải được ngay bây giờ: hệ thống
                không lưu mật khẩu. Hãy giữ file ở nơi an toàn và xoá sau khi đã phát mật khẩu.
              </p>
              <div className="row">
                <button type="button" className="button button-primary" onClick={downloadPasswords}>
                  Tải file mật khẩu tạm (.csv)
                </button>
                {downloaded && <span className="muted">Đã tải.</span>}
              </div>
            </>
          )}
          <ResultTable rows={rows} statuses={job.current.statuses} />
          <div className="row row-end">
            <button
              type="button"
              className="button"
              onClick={() => {
                if (hasUnsavedPasswords && !window.confirm('Bạn chưa tải file mật khẩu tạm. Vẫn bỏ kết quả này?')) return;
                reset();
              }}
            >
              Import file khác
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function ProgressBar({ label, value, total }: { label: string; value: number; total: number }) {
  return (
    <label className="progress">
      <span>
        {label}: {value}/{total}
      </span>
      <progress value={value} max={Math.max(total, 1)} />
    </label>
  );
}

function PreviewTable(props: { rows: ImportRow[]; existing: Set<string> | null; updateExisting: boolean }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th className="num">Dòng</th>
            <th>Mã định danh</th>
            <th>Họ tên</th>
            <th>Company code</th>
            <th>Vai trò</th>
            <th>Mật khẩu</th>
            <th>Ghi chú</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => {
            const exists = props.existing?.has(row.identifier.toLowerCase()) ?? false;
            return (
              <tr key={row.line} className={row.errors.length > 0 ? 'row-bad' : undefined}>
                <td className="num">{row.line}</td>
                <td className="mono">{row.identifier}</td>
                <td>{row.name}</td>
                <td className="mono">{row.companyCode ?? <span className="muted">(file không có cột)</span>}</td>
                <td className="nowrap">{ROLE_LABEL[row.role]}</td>
                <td>{row.password === '' ? 'Tự sinh' : 'Theo file'}</td>
                <td>
                  {row.errors.length > 0 ? (
                    <span className="text-bad">{row.errors.join('; ')}</span>
                  ) : exists ? (
                    <Badge tone="neutral">{props.updateExisting ? 'Đã có: sẽ cập nhật' : 'Đã có: sẽ bỏ qua'}</Badge>
                  ) : (
                    <Badge tone="good">Sẽ tạo mới</Badge>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ResultTable(props: { rows: ImportRow[]; statuses: Map<number, { status: RowStatus; reason?: string }> }) {
  const shown = props.rows.slice(0, PREVIEW_LIMIT);
  return (
    <>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="num">Dòng</th>
              <th>Mã định danh</th>
              <th>Họ tên</th>
              <th>Kết quả</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const label = STATUS_LABEL[props.statuses.get(row.line)?.status ?? 'invalid'];
              return (
                <tr key={row.line}>
                  <td className="num">{row.line}</td>
                  <td className="mono">{row.identifier}</td>
                  <td>{row.name}</td>
                  <td>
                    <Badge tone={label.tone}>{label.text}</Badge>
                    {row.errors.length > 0 && <span className="text-bad"> {row.errors.join('; ')}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {props.rows.length > shown.length && (
        <p className="muted">…và {props.rows.length - shown.length} dòng nữa không hiển thị.</p>
      )}
    </>
  );
}
