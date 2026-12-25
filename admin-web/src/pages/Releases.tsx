import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Badge, ConfirmDialog, CopyButton, ErrorNote, Field, Modal } from '../components/ui';
import {
  type AppRelease,
  type AppReleaseList,
  deleteAppRelease,
  listAppReleases,
  updateAppRelease,
  uploadAppRelease,
} from '../lib/api';
import { describeError, formatDateTime } from '../lib/messages';
import { formatSize, releaseFormError, versionFromFileName } from '../lib/releaseVersion';

const NOTES_MAX = 2000;

export function ReleasesPage() {
  const [list, setList] = useState<AppReleaseList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [published, setPublished] = useState<AppRelease | null>(null);
  const [editing, setEditing] = useState<AppRelease | null>(null);
  const [deleting, setDeleting] = useState<AppRelease | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await listAppReleases());
      setError(null);
    } catch (failure) {
      setError(describeError(failure));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!list) {
    return (
      <section className="stack">
        <ErrorNote message={error} />
        {!error && <p className="muted">Đang tải…</p>}
      </section>
    );
  }

  const latest = list.releases[0] ?? null;

  return (
    <section className="stack">
      <ErrorNote message={error} />
      {published && (
        <p className="note note-good" role="status">
          Đã phát hành bản {published.version} (build {published.build}). Người dùng sẽ được nhắc cập nhật ở lần mở app kế tiếp.
        </p>
      )}

      <div className="panel stack">
        <h2>Trang tải cho người dùng</h2>
        <p className="muted">
          Gửi địa chỉ này cho người kiểm kê. Trang luôn hiện bản mới nhất và không cần đăng nhập. App cũng tự kiểm tra bản mới mỗi
          lần mở.
        </p>
        <div className="row">
          <a className="mono" href={list.download_page_url} target="_blank" rel="noreferrer">
            {list.download_page_url}
          </a>
          <CopyButton text={list.download_page_url} />
        </div>
      </div>

      <UploadPanel
        latest={latest}
        onPublished={async (release) => {
          setPublished(release);
          await load();
        }}
      />

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Phiên bản</th>
              <th>Build</th>
              <th>Phát hành</th>
              <th>Người phát hành</th>
              <th>Dung lượng</th>
              <th>Nội dung thay đổi</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.releases.map((release) => (
              <tr key={release.build} className={release.build < list.min_build ? 'row-dim' : undefined}>
                <td>
                  <div className="badges">
                    <strong>{release.version}</strong>
                    {release === latest && <Badge tone="good">Mới nhất</Badge>}
                    {release.mandatory && <Badge tone="warn">Bắt buộc</Badge>}
                    {release.build < list.min_build && <Badge tone="neutral">Đã bị chặn</Badge>}
                  </div>
                </td>
                <td className="mono">{release.build}</td>
                <td className="nowrap">{formatDateTime(release.released_at)}</td>
                <td className="mono">{release.released_by === 'ci' ? 'CI' : release.released_by}</td>
                <td className="nowrap">{formatSize(release.size)}</td>
                <td style={{ whiteSpace: 'pre-line' }}>{release.notes || '—'}</td>
                <td>
                  <div className="row row-end">
                    <a className="button button-small" href={release.download_url}>
                      Tải
                    </a>
                    <button type="button" className="button button-small" onClick={() => setEditing(release)}>
                      Sửa
                    </button>
                    <button type="button" className="button button-small button-danger-quiet" onClick={() => setDeleting(release)}>
                      Xoá
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.releases.length === 0 && <p className="empty">Chưa có bản nào được phát hành.</p>}
      </div>

      {editing && (
        <EditDialog
          release={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Xoá bản phát hành"
          message={
            <>
              Xoá bản <strong>{deleting.version}</strong> (build {deleting.build}) và file APK của nó. Máy đã cài bản này vẫn dùng
              được{deleting === latest ? '; bản liền trước sẽ thành bản mới nhất' : ''}. Số build {deleting.build} không phát hành
              lại được: bản thay thế phải mang số build mới.
            </>
          }
          confirmLabel="Xoá"
          danger
          onConfirm={async () => {
            try {
              await deleteAppRelease(deleting.build);
            } catch (failure) {
              throw new Error(describeError(failure));
            }
            setDeleting(null);
            setPublished(null);
            await load();
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </section>
  );
}

function UploadPanel(props: { latest: AppRelease | null; onPublished: (release: AppRelease) => Promise<void> }) {
  const { latest } = props;
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState('');
  const [build, setBuild] = useState('');
  const [notes, setNotes] = useState('');
  const [mandatory, setMandatory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  function chooseFile(chosen: File | null) {
    setFile(chosen);
    setError(null);
    if (!chosen) return;
    // Files built by the pipeline carry both numbers in their name.
    const named = versionFromFileName(chosen.name);
    if (named) {
      setVersion(named.version);
      setBuild(String(named.build));
    } else if (latest && build === '') {
      setBuild(String(latest.build + 1));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = releaseFormError({ file, version, build }, latest);
    if (problem || !file) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const release = await uploadAppRelease(file, { version, build: Number(build), notes: notes.trim(), mandatory });
      setFile(null);
      setVersion('');
      setBuild('');
      setNotes('');
      setMandatory(false);
      if (fileInput.current) fileInput.current.value = '';
      await props.onPublished(release);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack" onSubmit={(event) => void submit(event)}>
      <h2>Phát hành bản mới</h2>
      <p className="muted">
        Thường thì pipeline trên GitHub tự build và phát hành. Dùng form này khi cần đưa lên một file APK build tay. Phiên bản và
        số build phải đúng với file: máy chủ không đọc được chúng từ bên trong APK.
        {latest && (
          <>
            {' '}
            Bản mới nhất hiện tại: <strong>{latest.version}</strong> (build {latest.build}).
          </>
        )}
      </p>
      <Field label="File APK" hint="Tối đa 100 MB.">
        <input
          ref={fileInput}
          className="input"
          type="file"
          accept=".apk,application/vnd.android.package-archive"
          disabled={busy}
          onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
        />
      </Field>
      <div className="row">
        <Field label="Phiên bản" hint="Dạng 1.2.3 (versionName).">
          <input
            className="input"
            value={version}
            inputMode="decimal"
            placeholder="1.0.0"
            disabled={busy}
            onChange={(event) => setVersion(event.target.value.trim())}
          />
        </Field>
        <Field label="Số build" hint="versionCode, tăng dần qua mỗi bản.">
          <input
            className="input"
            value={build}
            inputMode="numeric"
            placeholder="1"
            disabled={busy}
            onChange={(event) => setBuild(event.target.value.trim())}
          />
        </Field>
      </div>
      <Field label="Nội dung thay đổi" hint="Mỗi dòng một ý. Người dùng thấy nội dung này trên trang tải và trong app.">
        <textarea
          className="input"
          rows={4}
          maxLength={NOTES_MAX}
          value={notes}
          disabled={busy}
          onChange={(event) => setNotes(event.target.value)}
        />
      </Field>
      <label className="check">
        <input type="checkbox" checked={mandatory} disabled={busy} onChange={(event) => setMandatory(event.target.checked)} />
        Bắt buộc cập nhật: máy đang dùng bản cũ hơn không vào được app cho tới khi cài bản này
      </label>
      <ErrorNote message={error} />
      <div className="row">
        <button type="submit" className="button button-primary" disabled={busy || !file}>
          {busy ? 'Đang tải lên…' : 'Phát hành'}
        </button>
        {busy && file && <span className="muted">Đang gửi {formatSize(file.size)}, đừng đóng trang.</span>}
      </div>
    </form>
  );
}

function EditDialog(props: { release: AppRelease; onClose: () => void; onSaved: () => Promise<void> }) {
  const { release } = props;
  const [notes, setNotes] = useState(release.notes);
  const [mandatory, setMandatory] = useState(release.mandatory);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await updateAppRelease(release.build, { notes: notes.trim(), mandatory });
      await props.onSaved();
    } catch (failure) {
      setError(describeError(failure));
      setBusy(false);
    }
  }

  return (
    <Modal title={`Sửa bản ${release.version} (build ${release.build})`} onClose={props.onClose} busy={busy}>
      <form onSubmit={(event) => void save(event)}>
        <div className="modal-body stack">
          <Field label="Nội dung thay đổi" hint="Mỗi dòng một ý.">
            <textarea
              className="input"
              rows={5}
              maxLength={NOTES_MAX}
              value={notes}
              disabled={busy}
              onChange={(event) => setNotes(event.target.value)}
            />
          </Field>
          <label className="check">
            <input type="checkbox" checked={mandatory} disabled={busy} onChange={(event) => setMandatory(event.target.checked)} />
            Bắt buộc cập nhật (chặn mọi bản cũ hơn bản này)
          </label>
          <ErrorNote message={error} />
        </div>
        <footer className="modal-footer">
          <button type="button" className="button" onClick={props.onClose} disabled={busy}>
            Huỷ
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? 'Đang lưu…' : 'Lưu'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
