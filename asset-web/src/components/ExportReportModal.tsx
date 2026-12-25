import { showDialog } from '../../../design-system/dialog';
import { Building2, CircleAlert, CircleCheck, Download, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { type CompanyGroup, type ExportScope, type PeriodSummary, exportScopedReport } from '../lib/api';
import { formatNumber, formatPeriod, quarterOfPeriod, toYearMonth, yearOfPeriod } from '../lib/assets';

const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));

function buildPeriodCode(month: string, year: number): string {
  return `${month}${String(year).slice(-2)}`;
}

export function ExportReportModal({
  open,
  companies,
  periods,
  initialCompany = 'ALL',
  initialPlant = 'ALL',
  initialScope = 'period',
  initialPeriod,
  initialQuarter,
  onClose,
}: {
  open: boolean;
  companies: CompanyGroup[];
  periods: PeriodSummary[];
  initialCompany?: string;
  initialPlant?: string;
  initialScope?: ExportScope;
  initialPeriod?: string;
  initialQuarter?: string;
  onClose: () => void;
}) {
  const lockedCompany = companies.length === 1 ? companies[0]!.company_code : null;
  const resolvedInitialCompany = lockedCompany ?? initialCompany;

  const sortedAllPeriodCodes = useMemo(
    () => [...new Set(periods.map((p) => p.period))].sort((a, b) => toYearMonth(a) - toYearMonth(b)),
    [periods],
  );
  const earliestCode = sortedAllPeriodCodes[0] ?? '0126';
  const latestCode = sortedAllPeriodCodes[sortedAllPeriodCodes.length - 1] ?? '1226';
  const defaultPeriod = initialPeriod ?? latestCode;

  const initialQMatch = initialQuarter ? /^(\d{4})-Q([1-4])$/.exec(initialQuarter) : null;

  const [scope, setScope] = useState<ExportScope>(initialScope);
  const [companyCode, setCompanyCode] = useState<string>(resolvedInitialCompany);
  const [plant, setPlant] = useState<string>(initialPlant);
  const [requestedPeriod, setPeriod] = useState<string>(defaultPeriod);
  const [quarter, setQuarter] = useState<number>(initialQMatch ? Number(initialQMatch[2]) : quarterOfPeriod(defaultPeriod));
  const [year, setYear] = useState<number>(initialQMatch ? Number(initialQMatch[1]) : yearOfPeriod(defaultPeriod));
  const [fromMonth, setFromMonth] = useState<string>(earliestCode.slice(0, 2));
  const [fromYear, setFromYear] = useState<number>(yearOfPeriod(earliestCode));
  const [toMonth, setToMonth] = useState<string>(latestCode.slice(0, 2));
  const [toYear, setToYear] = useState<number>(yearOfPeriod(latestCode));
  const [includeDeleted, setIncludeDeleted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneFile, setDoneFile] = useState<string | null>(null);

  const fromPeriod = buildPeriodCode(fromMonth, fromYear);
  const toPeriod = buildPeriodCode(toMonth, toYear);
  const rangeInvalid = scope === 'range' && toYearMonth(fromPeriod) > toYearMonth(toPeriod);

  const plantOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const company of companies) {
      if (companyCode !== 'ALL' && company.company_code !== companyCode) continue;
      for (const p of company.plants) {
        map.set(p.plant, p.plant_name);
      }
    }
    if (map.size === 0) {
      for (const p of periods) {
        if (companyCode !== 'ALL' && p.company_code !== companyCode) continue;
        map.set(p.plant, p.plant_name);
      }
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [companies, periods, companyCode]);

  const scopedPeriodOptions = useMemo(() => {
    const filtered = periods.filter((p) => {
      if (companyCode !== 'ALL' && p.company_code !== companyCode) return false;
      if (plant !== 'ALL' && p.plant !== plant) return false;
      return true;
    });
    return [...new Set(filtered.map((p) => p.period))].sort((a, b) => toYearMonth(b) - toYearMonth(a));
  }, [periods, companyCode, plant]);

  const period = scopedPeriodOptions.includes(requestedPeriod) ? requestedPeriod : scopedPeriodOptions[0] ?? '';

  const yearOptions = useMemo(() => {
    const ys = new Set(periods.map((p) => yearOfPeriod(p.period)));
    const current = new Date().getFullYear();
    ys.add(current);
    ys.add(current - 1);
    return [...ys].sort((a, b) => b - a);
  }, [periods]);

  const preview = useMemo(() => {
    const fromYm = toYearMonth(fromPeriod);
    const toYm = toYearMonth(toPeriod);
    const match = periods.filter((p) => {
      if (companyCode !== 'ALL' && p.company_code !== companyCode) return false;
      if (plant !== 'ALL' && p.plant !== plant) return false;
      if (scope === 'period') return p.period === period;
      if (scope === 'quarter') return yearOfPeriod(p.period) === year && quarterOfPeriod(p.period) === quarter;
      if (scope === 'range') {
        const ym = toYearMonth(p.period);
        return ym >= fromYm && ym <= toYm;
      }
      return yearOfPeriod(p.period) === year;
    });
    return {
      periodCount: match.length,
      rowCount: match.reduce((sum, p) => sum + (includeDeleted ? p.counted_rows : p.active_counted_rows), 0),
    };
  }, [periods, companyCode, plant, scope, period, quarter, year, fromPeriod, toPeriod, includeDeleted]);

  if (!open) return null;

  function handleCompanyChange(nextCompany: string) {
    setCompanyCode(nextCompany);
    setDoneFile(null);
    if (plant !== 'ALL') {
      const stillValid =
        companies
          .find((c) => c.company_code === nextCompany)
          ?.plants.some((p) => p.plant === plant) ??
        nextCompany === 'ALL';
      if (!stillValid) setPlant('ALL');
    }
  }

  async function handleExport() {
    if (rangeInvalid || !preview.periodCount) return;
    setBusy(true);
    setError(null);
    setDoneFile(null);
    try {
      const filename = await exportScopedReport({
        scope,
        companyCode,
        plant,
        period: scope === 'period' ? period : undefined,
        fromPeriod: scope === 'range' ? fromPeriod : undefined,
        toPeriod: scope === 'range' ? toPeriod : undefined,
        quarter: scope === 'quarter' ? quarter : undefined,
        year: scope === 'quarter' || scope === 'year' ? year : undefined,
        includeDeleted,
      });
      setDoneFile(filename);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không xuất được báo cáo Excel.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      className="casla-dialog modal-backdrop no-print"
      ref={showDialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      aria-label="Xuất báo cáo kiểm kê"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="modal-card export-modal-card" onChange={() => { setError(null); setDoneFile(null); }}>
        <div className="modal-head">
          <div>
            <h2>Xuất báo cáo Excel (.xlsx)</h2>
            <p className="cell-muted">Gồm 2 sheet: Tổng hợp theo nhà máy &amp; Chi tiết BBKK (Plant, kỳ và 21 cột nghiệp vụ).</p>
          </div>
          <button type="button" className="icon-button" aria-label="Đóng" onClick={onClose} disabled={busy}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <nav className="seg export-scope-seg" aria-label="Phạm vi báo cáo">
          {(
            [
              ['period', 'Theo kỳ'],
              ['quarter', 'Theo quý'],
              ['year', 'Theo năm'],
              ['range', 'Khoảng kỳ'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-current={scope === value ? 'true' : undefined}
              onClick={() => {
                setScope(value);
                setError(null);
                setDoneFile(null);
              }}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="auth-form">
          <div className="export-grid-2">
            <label className="auth-field">
              <span className="field-label">Công ty</span>
              {lockedCompany ? (
                <span className="scope-pill export-company-locked">
                  <Building2 size={14} aria-hidden="true" />
                  <span>
                    {companies[0]!.company_code} — {companies[0]!.company_name}
                  </span>
                </span>
              ) : (
                <select
                  className="period-select export-select"
                  value={companyCode}
                  onChange={(event) => handleCompanyChange(event.target.value)}
                >
                  <option value="ALL">Tất cả công ty ({companies.length})</option>
                  {companies.map((c) => (
                    <option key={c.company_code} value={c.company_code}>
                      {c.company_code} — {c.company_name}
                    </option>
                  ))}
                </select>
              )}
            </label>

            <label className="auth-field">
              <span className="field-label">Nhà máy (Plant)</span>
              <select
                className="period-select export-select"
                value={plant}
                onChange={(event) => {
                  setPlant(event.target.value);
                  setDoneFile(null);
                }}
              >
                <option value="ALL">Tất cả nhà máy ({plantOptions.length})</option>
                {plantOptions.map(([code, name]) => (
                  <option key={code} value={code}>
                    {code} — {name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {scope === 'period' ? (
            <label className="auth-field">
              <span className="field-label">Kỳ kiểm kê</span>
              <select
                className="period-select export-select"
                value={period}
                onChange={(event) => setPeriod(event.target.value)}
              >
                {scopedPeriodOptions.map((code) => (
                  <option key={code} value={code}>
                    Tháng {formatPeriod(code)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {scope === 'quarter' ? (
            <div className="export-grid-2">
              <label className="auth-field">
                <span className="field-label">Quý</span>
                <select
                  className="period-select export-select"
                  value={quarter}
                  onChange={(event) => setQuarter(Number(event.target.value))}
                >
                  <option value={1}>Quý 1 (T1–T3)</option>
                  <option value={2}>Quý 2 (T4–T6)</option>
                  <option value={3}>Quý 3 (T7–T9)</option>
                  <option value={4}>Quý 4 (T10–T12)</option>
                </select>
              </label>
              <label className="auth-field">
                <span className="field-label">Năm</span>
                <select
                  className="period-select export-select"
                  value={year}
                  onChange={(event) => setYear(Number(event.target.value))}
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          {scope === 'year' ? (
            <label className="auth-field">
              <span className="field-label">Năm</span>
              <select
                className="period-select export-select"
                value={year}
                onChange={(event) => setYear(Number(event.target.value))}
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    Năm {y}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {scope === 'range' ? (
            <div className="range-row">
              <div className="auth-field">
                <span className="field-label">Từ kỳ</span>
                <div className="range-pair">
                  <select
                    className="period-select export-select"
                    aria-label="Tháng bắt đầu"
                    value={fromMonth}
                    onChange={(event) => setFromMonth(event.target.value)}
                  >
                    {MONTHS.map((m) => (
                      <option key={m} value={m}>
                        T{m}
                      </option>
                    ))}
                  </select>
                  <select
                    className="period-select export-select"
                    aria-label="Năm bắt đầu"
                    value={fromYear}
                    onChange={(event) => setFromYear(Number(event.target.value))}
                  >
                    {yearOptions.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="auth-field">
                <span className="field-label">Đến kỳ</span>
                <div className="range-pair">
                  <select
                    className="period-select export-select"
                    aria-label="Tháng kết thúc"
                    value={toMonth}
                    onChange={(event) => setToMonth(event.target.value)}
                  >
                    {MONTHS.map((m) => (
                      <option key={m} value={m}>
                        T{m}
                      </option>
                    ))}
                  </select>
                  <select
                    className="period-select export-select"
                    aria-label="Năm kết thúc"
                    value={toYear}
                    onChange={(event) => setToYear(Number(event.target.value))}
                  >
                    {yearOptions.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          ) : null}

          <label className="inline-check">
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(event) => setIncludeDeleted(event.target.checked)}
            />
            Bao gồm cả các dòng đã đánh dấu xoá
          </label>

          {rangeInvalid ? (
            <div className="notice notice-error" role="alert">
              <CircleAlert size={17} aria-hidden="true" />
              <span>Kỳ bắt đầu ({formatPeriod(fromPeriod)}) phải nhỏ hơn hoặc bằng kỳ kết thúc ({formatPeriod(toPeriod)}).</span>
            </div>
          ) : (
            <div className="notice export-preview-box">
              <span>
                Dự kiến xuất <strong>{preview.periodCount}</strong> bộ dữ liệu kỳ ·{' '}
                <strong>{formatNumber(preview.rowCount)}</strong> dòng kiểm kê
                {scope === 'range' ? (
                  <>
                    {' '}
                    ({formatPeriod(fromPeriod)} → {formatPeriod(toPeriod)})
                  </>
                ) : null}
                .
              </span>
            </div>
          )}

          {error ? (
            <div className="notice notice-error" role="alert">
              <CircleAlert size={17} aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}
          {doneFile ? (
            <div className="notice notice-success" role="status">
              <CircleCheck size={17} aria-hidden="true" />
              <span>Đã tải xuống file: <strong>{doneFile}</strong></span>
            </div>
          ) : null}

          <div className="drawer-actions export-actions-end">
            <button type="button" className="btn" onClick={onClose} disabled={busy}>
              Đóng
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !preview.periodCount || rangeInvalid}
              onClick={() => void handleExport()}
            >
              <Download size={16} aria-hidden="true" />
              {busy ? 'Đang xuất file…' : 'Xuất Excel (.xlsx)'}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
