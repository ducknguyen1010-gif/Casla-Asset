import { type ChangeEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Badge, ErrorNote } from '../components/ui';
import {
  ApiError,
  type MasterDepartment,
  type MasterPlant,
  type MasterStatus,
  type StoredMaster,
  getMasterData,
  saveMasterData,
} from '../lib/api';
import { type ParsedMaster, diffDepartments, diffPlants, parseMasterFile } from '../lib/masterFile';
import { describeError, formatDateTime } from '../lib/messages';

const ERROR_LIMIT = 50;

type RowNote = { text: string; tone: 'good' | 'warn' | 'accent' };

/**
 * The plant, status and department lists the app works with. They used to be read from
 * Master Data.xlsx on OneDrive on every request; now an admin uploads that file here and the
 * Worker keeps the three sheets in its database.
 */
export function MasterDataPage() {
  const [stored, setStored] = useState<StoredMaster | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [file, setFile] = useState<{ name: string; parsed: ParsedMaster } | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setStored(await getMasterData());
      setLoadError(null);
    } catch (failure) {
      // 404 for the route itself: this web is newer than the Worker it talks to.
      const outdated = failure instanceof ApiError && failure.code === 'not_found';
      setLoadError(
        outdated
          ? 'Server đang kết nối chưa có chức năng Danh mục (backend chưa được deploy bản mới), nên chưa xem và chưa lưu được danh mục.'
          : describeError(failure),
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function reset() {
    setFile(null);
    setSaveError(null);
    if (picker.current) picker.current.value = '';
  }

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    if (!chosen) return;
    setSaveError(null);
    setSaved(null);
    setReading(true);
    setFile(null);
    try {
      setFile({ name: chosen.name, parsed: await parseMasterFile(chosen) });
    } finally {
      setReading(false);
    }
  }

  const parsed = file?.parsed ?? null;
  const usable = parsed !== null && !parsed.fileError;
  const diff = useMemo(() => (usable && stored ? diffPlants(stored.plants, parsed.plants) : null), [usable, parsed, stored]);
  const statusesChanged =
    usable && stored !== null && JSON.stringify(stored.statuses ?? []) !== JSON.stringify(parsed.statuses);
  const departmentDiff = useMemo(
    () => (usable && stored ? diffDepartments(stored.departments, parsed.departments) : null),
    [usable, parsed, stored],
  );
  const departmentsChanged = departmentDiff !== null && departmentDiff.added + departmentDiff.removed + departmentDiff.renamed > 0;
  const nothingChanges =
    diff !== null &&
    stored?.plants != null &&
    diff.added.length + diff.removed.length + diff.changed.length === 0 &&
    !statusesChanged &&
    !departmentsChanged;
  const canSave = usable && parsed.errors.length === 0 && stored !== null && !saving;

  async function save() {
    if (!usable) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await saveMasterData({ plants: parsed.plants, statuses: parsed.statuses, departments: parsed.departments });
      // A Worker older than this web stores the two lists it knows and says nothing about the third.
      const departments =
        typeof result.departments === 'number'
          ? `${result.departments} bộ phận`
          : 'chưa lưu bộ phận nào (backend chưa được deploy bản mới)';
      setSaved(`Đã lưu ${result.plants} plant, ${result.statuses} trạng thái, ${departments}. App nhận danh mục mới ngay ở lần tải kế tiếp.`);
      reset();
      await load();
    } catch (failure) {
      setSaveError(describeError(failure));
    } finally {
      setSaving(false);
    }
  }

  const notes = new Map<string, RowNote>();
  for (const entry of diff?.added ?? []) notes.set(entry.plant, { text: 'Mới', tone: 'good' });
  for (const entry of diff?.changed ?? []) notes.set(entry.plant, { text: 'Đổi tên', tone: 'accent' });
  for (const entry of diff?.moved ?? []) notes.set(entry.plant, { text: 'Đổi công ty', tone: 'warn' });

  return (
    <section className="stack master">
      <div className="stack">
        <div className="row master-header">
          <div>
            <h1>Danh mục</h1>
            {stored?.updated_at && (
              <p className="muted">Cập nhật {formatDateTime(stored.updated_at)}{stored.updated_by && <> bởi {stored.updated_by}</>}</p>
            )}
          </div>
          <div className="row">
            <button type="button" className="button button-primary row" disabled={saving || reading} onClick={() => picker.current?.click()}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M12 16V3m-6 6 6-6 6 6M3 15v5h18v-5" />
              </svg>
              {reading ? 'Đang đọc…' : file ? 'Chọn file khác' : 'Tải Excel lên'}
            </button>
            <input hidden ref={picker} type="file" aria-label="Chọn file Master Data" accept=".xlsx" onChange={choose} onClick={(e) => { e.currentTarget.value = ''; }} />
          </div>
        </div>
        <details className="master-help muted">
          <summary>Hướng dẫn tải Master Data.xlsx</summary>
          <p>Khi Kế toán cập nhật file, hãy tải lại tại đây. Dữ liệu lưu trực tiếp trong Supabase. File cần có 3 sheet:</p>
          <ul>
            <li><strong>DM Plant</strong> — Company Code, Tên công ty, Mã Plant, Tên plant</li>
            <li><strong>DM Trạng thái</strong> — Mã TT, Tên TT, SLKK</li>
            <li><strong>BP sử dụng</strong> — Plant, Mã BP, BP sử dụng</li>
          </ul>
          <p>Bạn có thể xem trước khi lưu. Mỗi lần lưu sẽ thay thế cả ba danh mục.</p>
        </details>
        <ErrorNote message={parsed?.fileError ?? null} />
        {saved && <p className="note note-good">{saved}</p>}
      </div>

      {file && usable && (
        <div className="panel stack">
          <h2>Xem trước: {file.name}</h2>
          <p className="badges">
            <Badge tone="neutral">{parsed.plants.length} plant</Badge>
            <Badge tone="neutral">{parsed.statuses.length} trạng thái</Badge>
            <Badge tone="neutral">{parsed.departments.length} bộ phận</Badge>
            {diff && diff.added.length > 0 && <Badge tone="good">Thêm {diff.added.length} plant</Badge>}
            {diff && diff.changed.length > 0 && <Badge tone="accent">Đổi {diff.changed.length} plant</Badge>}
            {diff && diff.removed.length > 0 && <Badge tone="bad">Bỏ {diff.removed.length} plant</Badge>}
            {statusesChanged && stored?.statuses != null && <Badge tone="accent">Danh mục trạng thái có thay đổi</Badge>}
            {departmentDiff && departmentDiff.added > 0 && <Badge tone="good">Thêm {departmentDiff.added} bộ phận</Badge>}
            {departmentDiff && departmentDiff.renamed > 0 && <Badge tone="accent">Đổi tên {departmentDiff.renamed} bộ phận</Badge>}
            {departmentDiff && departmentDiff.removed > 0 && <Badge tone="bad">Bỏ {departmentDiff.removed} bộ phận</Badge>}
          </p>

          {parsed.errors.length > 0 && (
            <div className="note note-error">
              <strong>{parsed.errors.length} dòng lỗi. Sửa trong file rồi chọn lại, danh mục chưa được lưu.</strong>
              <ul>
                {parsed.errors.slice(0, ERROR_LIMIT).map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
              {parsed.errors.length > ERROR_LIMIT && <p>…và {parsed.errors.length - ERROR_LIMIT} lỗi nữa.</p>}
            </div>
          )}

          {diff && diff.removed.length > 0 && (
            <p className="note note-warn">
              File không còn {diff.removed.length} plant đang dùng:{' '}
              <strong>{diff.removed.map((entry) => `${entry.plant} (${entry.plant_name})`).join(', ')}</strong>. Lưu xong, không ai
              kiểm kê được các plant này nữa.
            </p>
          )}
          {diff && diff.moved.length > 0 && (
            <p className="note note-warn">
              {diff.moved.length} plant chuyển sang công ty khác: <strong>{diff.moved.map((entry) => entry.plant).join(', ')}</strong>.
              Người dùng của công ty cũ sẽ không còn thấy chúng.
            </p>
          )}
          {nothingChanges && <p className="muted">File giống hệt danh mục đang dùng.</p>}

          <Catalog plants={parsed.plants} statuses={parsed.statuses} departments={parsed.departments} notes={notes} />
          <p className="note note-warn">Khi lưu, dữ liệu trong file sẽ thay thế toàn bộ cả 3 danh mục, kể cả các dòng đang ẩn do lọc.</p>
          <ErrorNote message={saveError} />
          <div className="row row-end">
            <button type="button" className="button" onClick={reset} disabled={saving}>
              Bỏ file này
            </button>
            <button type="button" className="button button-primary" disabled={!canSave} onClick={() => void save()}>
              {saving ? 'Đang lưu…' : 'Lưu danh mục'}
            </button>
          </div>
        </div>
      )}

      <div className="panel stack">
        {usable && <h2>Danh mục đang dùng</h2>}
        <ErrorNote message={loadError} />
        {stored === null && !loadError && <p className="muted">Đang tải…</p>}
        {stored !== null && (stored.plants === null || stored.statuses === null) && (
          <p className="note note-warn">
            Chưa có danh mục. App chưa chọn được nhà máy và mọi thao tác kiểm kê đều báo lỗi cho tới khi bạn tải file Master Data
            lên.
          </p>
        )}
        {stored?.plants != null && stored.statuses != null && (
          <Catalog plants={stored.plants} statuses={stored.statuses} departments={stored.departments ?? []} />
        )}
      </div>
    </section>
  );
}

function PlantTable({ plants, notes }: { plants: MasterPlant[]; notes?: Map<string, RowNote> }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Company code</th>
            <th>Tên công ty</th>
            <th>Mã plant</th>
            <th>Tên plant</th>
            {notes && <th>Thay đổi</th>}
          </tr>
        </thead>
        <tbody>
          {plants.map((entry, index) => {
            const note = notes?.get(entry.plant);
            return (
              // The index keeps rows apart while a file still lists a plant twice.
              <tr key={`${entry.plant}-${index}`}>
                <td className="mono">{entry.company_code}</td>
                <td>{entry.company_name}</td>
                <td className="mono">{entry.plant}</td>
                <td>{entry.plant_name}</td>
                {notes && <td>{note && <Badge tone={note.tone}>{note.text}</Badge>}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function StatusTable({ statuses }: { statuses: MasterStatus[] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Mã trạng thái</th>
            <th>Tên trạng thái</th>
            <th>SLKK mặc định</th>
          </tr>
        </thead>
        <tbody>
          {statuses.map((entry, index) => (
            <tr key={`${entry.code}-${index}`}>
              <td className="mono">{entry.code}</td>
              <td>{entry.name}</td>
              <td className="mono">{entry.default_quantity ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DepartmentTable({ departments }: { departments: MasterDepartment[] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Plant</th>
            <th>Mã bộ phận</th>
            <th>Bộ phận sử dụng</th>
          </tr>
        </thead>
        <tbody>
          {departments.map((entry, index) => (
            // The index keeps rows apart while a file still lists a department twice.
            <tr key={`${entry.plant}-${entry.code}-${index}`}>
              <td className="mono">{entry.plant}</td>
              <td className="mono">{entry.code}</td>
              <td>{entry.name}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const tabs = [
  { label: 'Plant', hint: 'Tìm mã, tên plant hoặc công ty' },
  { label: 'Trạng thái', hint: 'Tìm mã hoặc tên trạng thái' },
  { label: 'Bộ phận sử dụng', hint: 'Tìm mã, tên bộ phận hoặc plant' },
];

function normalizeSearch(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
}

type CatalogProps = Pick<ParsedMaster, 'plants' | 'statuses' | 'departments'> & { notes?: Map<string, RowNote> };

function Catalog({ plants, statuses, departments, notes }: CatalogProps) {
  const id = useId();
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState('');
  const [plant, setPlant] = useState('');
  const counts = useMemo(() => {
    const byPlant = new Map<string, number>();
    for (const entry of departments) byPlant.set(entry.plant, (byPlant.get(entry.plant) ?? 0) + 1);
    return [...byPlant].sort(([a], [b]) => a.localeCompare(b));
  }, [departments]);
  const chosen = counts.some(([code]) => code === plant) ? plant : '';
  const totals = [plants.length, statuses.length, departments.length];
  const term = normalizeSearch(query.trim());
  const matches = (...fields: string[]) => !term || normalizeSearch(fields.join(' ')).includes(term);
  const visiblePlants = active === 0 ? plants.filter(p => matches(p.plant, p.plant_name, p.company_code, p.company_name)) : [];
  const visibleStatuses = active === 1 ? statuses.filter(s => matches(s.code, s.name)) : [];
  const visibleDepartments = active === 2 ? departments.filter(d =>
    (!chosen || d.plant === chosen) && matches(d.code, d.name, d.plant)
  ) : [];
  const shown = visiblePlants.length + visibleStatuses.length + visibleDepartments.length;

  function select(index: number) {
    if (index === active) return;
    setActive(index);
    setQuery('');
    setPlant('');
  }

  return (
    <>
      <div className="master-tabs" role="tablist" aria-label={notes ? 'Xem trước Excel' : 'Danh mục đang dùng'}>
        {tabs.map(({ label }, index) => (
          <button key={label} type="button" role="tab" id={id + '-' + index} aria-controls={id}
            aria-selected={index === active} tabIndex={index === active ? 0 : -1}
            onClick={() => select(index)}
            onKeyDown={event => {
              const next = { ArrowLeft: (index + 2) % 3, ArrowRight: (index + 1) % 3, Home: 0, End: 2 };
              if (!Object.hasOwn(next, event.key)) return;
              event.preventDefault();
              const target = next[event.key as keyof typeof next];
              select(target);
              document.getElementById(id + '-' + target)?.focus();
            }}>
            {label} <span>{totals[index]}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={id} aria-labelledby={id + '-' + active} className="stack">
        <div className="row">
          <label className="master-search">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
            </svg>
            <input className="input" type="search" placeholder={tabs[active]!.hint} aria-label={tabs[active]!.hint}
              value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          {active === 2 && (
            <select className="input master-filter" aria-label="Lọc bộ phận theo plant" value={chosen} onChange={event => setPlant(event.target.value)}>
              <option value="">Tất cả plant</option>
              {counts.map(([code, count]) => <option key={code} value={code}>{code} ({count})</option>)}
            </select>
          )}
          <span className="muted master-results" role="status">{shown} / {totals[active]} dòng</span>
        </div>
        {shown === 0 && (
          <p className="empty">
            {totals[active] ? 'Không tìm thấy kết quả phù hợp.' : active === 2
              ? 'Chưa có bộ phận sử dụng. App chỉ gợi ý các bộ phận có trong chứng từ của kỳ.'
              : 'Chưa có dữ liệu.'}
          </p>
        )}
        {visiblePlants.length > 0 && <PlantTable plants={visiblePlants} notes={notes} />}
        {visibleStatuses.length > 0 && <StatusTable statuses={visibleStatuses} />}
        {visibleDepartments.length > 0 && <DepartmentTable departments={visibleDepartments} />}
      </div>
    </>
  );
}
