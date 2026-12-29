import { ArrowLeftRight, ChevronRight, ImageIcon, PackageSearch, Printer, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { type AssetMediaMap, resolveMediaUrl } from '../lib/api';
import { type AssetViewModel, type InventoryState, STATE_META, formatNumber, formatPeriod, plain } from '../lib/assets';

export interface AssetFilter {
  q?: string;
  state?: InventoryState | 'ALL';
  dept?: string;
  doc?: string;
  semantic?: string;
}

/** The person filter's value for assets nobody manages yet. */
const UNASSIGNED = '-';

const STATES: InventoryState[] = ['MATCHED', 'UNCOUNTED', 'DIFF', 'EXTRA'];

export function AssetsPage({
  assets,
  media,
  initialFilter,
  showScopeColumn = false,
  onSelectAsset,
  onPrintAssets,
  onTransfer,
  labels,
  onCreate,
}: {
  assets: AssetViewModel[];
  media: AssetMediaMap;
  initialFilter: AssetFilter;
  showScopeColumn?: boolean;
  onSelectAsset: (asset: AssetViewModel) => void;
  labels: boolean;
  onCreate?: () => void;
  onTransfer?: (assets: AssetViewModel[]) => void;
  onPrintAssets?: (assets: AssetViewModel[]) => void;
}) {
  const [query, setQuery] = useState(initialFilter.q ?? '');
  const [state, setState] = useState<InventoryState | 'ALL'>(initialFilter.state ?? 'ALL');
  const [dept, setDept] = useState(initialFilter.dept ?? '');
  const [doc, setDoc] = useState(initialFilter.doc ?? '');
  const [semantic, setSemantic] = useState(initialFilter.semantic ?? '');
  const [person, setPerson] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (initialFilter.q !== undefined) setQuery(initialFilter.q);
    if (initialFilter.state !== undefined) setState(initialFilter.state);
    if (initialFilter.dept !== undefined) setDept(initialFilter.dept);
    if (initialFilter.doc !== undefined) setDoc(initialFilter.doc);
    if (initialFilter.semantic !== undefined) setSemantic(initialFilter.semantic);
  }, [initialFilter]);

  const departments = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of assets) {
      if (a.departmentCode) map.set(a.departmentCode, a.departmentName ? `${a.departmentCode} · ${a.departmentName}` : a.departmentCode);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [assets]);

  const documents = useMemo(
    () => [...new Set(assets.map((a) => a.document).filter(Boolean))].sort(),
    [assets],
  );

  const people = useMemo(
    () => [...new Set(assets.flatMap((a) => [a.holder ?? '', a.usedBy ?? '']).filter(Boolean))].sort(),
    [assets],
  );

  const base = useMemo(() => {
    const q = plain(query.trim());
    return assets.filter((asset) => {
      if (dept && asset.departmentCode !== dept) return false;
      if (doc && asset.document !== doc) return false;
      if (semantic && asset.semanticStatus !== semantic) return false;
      if (person === UNASSIGNED ? asset.holder || asset.outOfDocument : person && asset.holder !== person && asset.usedBy !== person) return false;
      if (!q) return true;
      return plain(
        [asset.assetCode, asset.assetName, asset.document, asset.departmentCode, asset.departmentName, asset.latestTaker, asset.holder, asset.usedBy, asset.latestStatus].join(' '),
      ).includes(q);
    });
  }, [assets, query, dept, doc, semantic, person]);

  const rows = state === 'ALL' ? base : base.filter((asset) => asset.inventoryState === state);

  const counts = useMemo(() => {
    const map: Record<string, number> = { ALL: base.length };
    for (const s of STATES) map[s] = 0;
    for (const a of base) map[a.inventoryState] = (map[a.inventoryState] ?? 0) + 1;
    return map;
  }, [base]);

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.key));
  const filtered = Boolean(query || dept || doc || semantic || person || state !== 'ALL');

  function toggle(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const r of rows) {
        if (allSelected) next.delete(r.key);
        else next.add(r.key);
      }
      return next;
    });
  }

  function reset() {
    setQuery('');
    setState('ALL');
    setDept('');
    setDoc('');
    setSemantic('');
    setPerson('');
  }

  const chosenAssets = rows.filter((a) => selected.has(a.key));
  // Assets found outside the book have no row to write the new person to.
  const movable = chosenAssets.filter((a) => !a.outOfDocument);
  const selectable = Boolean(onPrintAssets || onTransfer);

  return (
    <section className="page">
      <header className="page-head">
        <div>
          <h1>{labels ? 'In tem QR kiểm kê' : 'Danh sách tài sản'}</h1>
          <p>{labels ? 'Lọc tài sản, chọn các dòng cần in rồi xem trước tem. Chỉ in các dòng đã chọn đang hiển thị.'
            : 'Chọn một tài sản để xem thông tin và lịch sử kiểm kê.'}</p>
        </div>
        <div className="page-actions">
        {labels ? (
          <button className="btn" disabled={!rows.length} onClick={toggleAll}>
            {allSelected ? 'Bỏ chọn' : 'Chọn tất cả'} ({rows.length})
          </button>
        ) : onCreate && (
          <button className="btn btn-primary" onClick={onCreate}>Tạo tài sản</button>
        )}
        {onPrintAssets && (chosenAssets.length > 0 || labels) ? (
          <button type="button" className="btn btn-primary" disabled={!chosenAssets.length} onClick={() => onPrintAssets(chosenAssets)}>
            <Printer size={16} aria-hidden="true" />
            In tem ({chosenAssets.length})
          </button>
        ) : null}
        </div>
      </header>

      <div className="surface">
        <div className="tabs" role="tablist" aria-label="Trạng thái kiểm kê">
          {(['ALL', ...STATES] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={state === key}
              onClick={() => setState(key)}
            >
              {key === 'ALL' ? 'Tất cả' : STATE_META[key].label}
              <span>{counts[key] ?? 0}</span>
            </button>
          ))}
        </div>

        <div className="toolbar">
          <label className="search-box">
            <Search size={16} aria-hidden="true" />
            <span className="sr-only">Tìm kiếm tài sản</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Tìm mã TS, tên, chứng từ, bộ phận, người quản lý, người sử dụng…"
            />
          </label>
          <select aria-label="Lọc theo bộ phận" value={dept} onChange={(event) => setDept(event.target.value)}>
            <option value="">Tất cả bộ phận</option>
            {departments.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
          <select aria-label="Lọc theo chứng từ" value={doc} onChange={(event) => setDoc(event.target.value)}>
            <option value="">Tất cả chứng từ</option>
            {documents.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <select aria-label="Lọc theo người quản lý hoặc sử dụng" value={person} onChange={(event) => setPerson(event.target.value)}>
            <option value="">Mọi người quản lý, sử dụng</option>
            <option value={UNASSIGNED}>Chưa có người quản lý</option>
            {people.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          {semantic ? (
            <button type="button" className="chip" aria-pressed="true" onClick={() => setSemantic('')}>
              Trạng thái: {semantic} ×
            </button>
          ) : null}
        </div>

        {selectable && chosenAssets.length > 0 && !labels ? (
          <div className="bulk-bar" role="region" aria-label="Thao tác hàng loạt">
            <span>Đã chọn {chosenAssets.length} tài sản</span>
            <span className="spacer" />
            {onTransfer && <button type="button" className="btn btn-sm" disabled={!movable.length} onClick={() => onTransfer(movable)}>
              <ArrowLeftRight size={15} aria-hidden="true" />
              Giao, bàn giao ({movable.length})
            </button>}
            {onPrintAssets && <button type="button" className="btn btn-sm" onClick={() => onPrintAssets(chosenAssets)}>
              <Printer size={15} aria-hidden="true" />
              In tem tài sản
            </button>}
            <button type="button" className="btn btn-sm" onClick={() => setSelected(new Set())}>
              Bỏ chọn
            </button>
          </div>
        ) : null}

        {rows.length === 0 ? (
          <div className="empty">
            <span className="empty-icon">
              <PackageSearch size={20} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <strong>{filtered ? 'Không tìm thấy tài sản khớp bộ lọc' : 'Chưa có dữ liệu tài sản trong kỳ này'}</strong>
            {filtered ? (
              <button type="button" className="link-btn" onClick={reset}>
                Xoá bộ lọc
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <div className="table-wrap asset-table">
              <table>
                <thead>
                  <tr>
                    <th hidden={!selectable} className="check-col">
                      <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Chọn tất cả" />
                    </th>
                    <th>Tài sản</th>
                    {showScopeColumn ? <th>Nhà máy / Kỳ</th> : null}
                    <th>Bộ phận</th>
                    <th>Chứng từ</th>
                    <th>SL SS</th>
                    <th>SL KK</th>
                    <th>Chênh lệch</th>
                    <th>Trạng thái</th>
                    <th aria-hidden="true" className="row-chevron" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((asset) => (
                    <tr
                      key={asset.key}
                      className={`row-link${selected.has(asset.key) ? ' is-selected' : ''}`}
                      onClick={() => onSelectAsset(asset)}
                    >
                      <td hidden={!selectable} className="check-col" onClick={(event) => event.stopPropagation()}>
                        <input
                          type="checkbox"
                          className="above-link"
                          checked={selected.has(asset.key)}
                          onChange={() => toggle(asset.key)}
                          aria-label={`Chọn ${asset.assetCode}`}
                        />
                      </td>
                      <td>
                        <div className="asset-cell-flex">
                          {media[asset.assetCode] ? (
                            <img
                              className="asset-thumb"
                              src={resolveMediaUrl(media[asset.assetCode]!.image_url)}
                              alt={asset.assetName || asset.assetCode}
                              loading="lazy"
                            />
                          ) : (
                            <span className="asset-thumb asset-thumb-empty" aria-hidden="true">
                              <ImageIcon size={16} />
                            </span>
                          )}
                          <div className="asset-name">
                            <span className="cell-title">{asset.assetName || '(Chưa có tên)'}</span>
                            <span className="asset-name-meta">
                              <span className="tag">{asset.assetCode}</span>
                              {asset.unit ? <span className="cell-sub">{asset.unit}</span> : null}
                            </span>
                            {asset.holder ? <span className="cell-sub">Quản lý: {asset.holder}</span> : null}
                            {asset.usedBy ? <span className="cell-sub">Sử dụng: {asset.usedBy}</span> : null}
                          </div>
                        </div>
                      </td>
                      {showScopeColumn ? (
                        <td>
                          <span className="cell-title mono">{asset.plant || '-'}</span>
                          <span className="cell-sub">{asset.period ? `Kỳ ${formatPeriod(asset.period)}` : '-'}</span>
                        </td>
                      ) : null}
                      <td>
                        <span className="cell-title">{asset.departmentName || '-'}</span>
                        {asset.departmentCode ? <span className="cell-sub mono">{asset.departmentCode}</span> : null}
                      </td>
                      <td className="mono">{asset.document || '-'}</td>
                      <td className="num">{formatNumber(asset.bookQuantity)}</td>
                      <td className="num">{asset.scanCount ? formatNumber(asset.countedQuantity) : '—'}</td>
                      <td className={`num ${asset.difference > 0 ? 'diff-pos' : asset.difference < 0 ? 'diff-neg' : ''}`}>
                        {!asset.scanCount || asset.outOfDocument ? '—' : asset.difference > 0 ? `+${formatNumber(asset.difference)}` : formatNumber(asset.difference)}
                      </td>
                      <td>
                        <span className="status" data-status={STATE_META[asset.inventoryState].semantic}>
                          {STATE_META[asset.inventoryState].label}
                        </span>
                        {asset.latestStatus ? <span className="cell-sub">{asset.latestStatus}</span> : null}
                      </td>
                      <td className="row-chevron" aria-hidden="true">
                        <ChevronRight size={16} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="asset-cards">
              {rows.map((asset) => (
                <button
                  key={asset.key}
                  type="button"
                  className="asset-card"
                  aria-pressed={labels ? selected.has(asset.key) : undefined}
                  onClick={() => labels ? toggle(asset.key) : onSelectAsset(asset)}
                >
                  <div className="asset-cell-flex asset-card-flex-full">
                    {media[asset.assetCode] ? (
                      <img
                        className="asset-thumb"
                        src={resolveMediaUrl(media[asset.assetCode]!.image_url)}
                        alt={asset.assetName || asset.assetCode}
                        loading="lazy"
                      />
                    ) : null}
                    <div className="asset-card-body">
                      <span className="asset-card-top">
                        {labels && selected.has(asset.key) && <span className="tag">Đã chọn</span>}
                        <strong>{asset.assetName || '(Chưa có tên)'}</strong>
                        <span className="status" data-status={STATE_META[asset.inventoryState].semantic}>
                          {STATE_META[asset.inventoryState].label}
                        </span>
                      </span>
                      <span className="asset-card-meta">
                        <span className="tag">{asset.assetCode}</span>
                        {showScopeColumn && (asset.plant || asset.period) ? (
                          <span className="mono">
                            {[asset.plant, asset.period ? formatPeriod(asset.period) : ''].filter(Boolean).join(' · ')}
                          </span>
                        ) : null}
                        {asset.departmentName ? <span>{asset.departmentName}</span> : null}
                        {asset.latestStatus ? <span>{asset.latestStatus}</span> : null}
                        {asset.usedBy ? <span>Sử dụng: {asset.usedBy}</span> : null}
                        <span className="num">
                          KK {asset.scanCount ? formatNumber(asset.countedQuantity) : '—'} / SS {formatNumber(asset.bookQuantity)}
                        </span>
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </>
        )}

        <div className="table-foot">
          <span>
            Hiển thị {formatNumber(rows.length)} / {formatNumber(assets.length)} tài sản
          </span>
        </div>
      </div>
    </section>
  );
}
