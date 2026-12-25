import {
  ChartColumn,
  QrCode,
  Building2,
  CalendarRange,
  ChevronRight,
  ClipboardList,
  Download,
  Factory,
  LayoutDashboard,
  LogOut,
  Package,
  RefreshCw,
  Search,
} from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { CompanyGroup, User } from '../lib/api';
import { formatPeriod, formatQuarterKey } from '../lib/assets';

export type Route = 'dashboard' | 'assets' | 'asset-detail' | 'records' | 'departments' | 'periods' | 'reports' | 'labels';
export type ViewMode = 'period' | 'quarter';

const NAV_GROUPS: { label: string; items: { id: Exclude<Route, 'asset-detail'>; label: string; icon: typeof LayoutDashboard }[] }[] = [
  {
    label: 'Vận hành',
    items: [
      { id: 'dashboard', label: 'Tổng quan', icon: LayoutDashboard },
      { id: 'assets', label: 'Danh sách tài sản', icon: Package },
      { id: 'labels', label: 'In tem QR', icon: QrCode },
      { id: 'reports', label: 'Báo cáo', icon: ChartColumn },
      { id: 'records', label: 'Lịch sử kiểm kê', icon: ClipboardList },
    ],
  },
  {
    label: 'Danh mục',
    items: [
      { id: 'departments', label: 'Bộ phận sử dụng', icon: Building2 },
      { id: 'periods', label: 'Nhà máy & Kỳ', icon: CalendarRange },
    ],
  },
];

const ROUTE_LABEL: Record<Route, string> = {
  dashboard: 'Tổng quan',
  assets: 'Danh sách tài sản',
  'asset-detail': 'Chi tiết tài sản',
  labels: 'In tem QR',
  reports: 'Báo cáo',
  records: 'Lịch sử kiểm kê',
  departments: 'Bộ phận sử dụng',
  periods: 'Nhà máy & Kỳ',
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function Layout({
  route,
  onNavigate,
  detailCrumb,
  user,
  onLogout,
  companies,
  selectedCompany,
  onChangeCompany,
  availablePlants,
  selectedPlant,
  onChangePlant,
  viewMode,
  onChangeViewMode,
  periodOptions,
  selectedPeriod,
  onChangePeriod,
  quarterOptions,
  selectedQuarter,
  onChangeQuarter,
  scopeSummary,
  hasData,
  onGlobalSearch,
  onReload,
  canPrint,
  onOpenExport,
  reloading,
  children,
}: {
  route: Route;
  onNavigate: (route: Exclude<Route, 'asset-detail'>) => void;
  detailCrumb?: string | null;
  user: User;
  onLogout: () => void;
  companies: CompanyGroup[];
  selectedCompany: string;
  onChangeCompany: (companyCode: string) => void;
  availablePlants: { plant: string; plant_name: string }[];
  selectedPlant: string;
  onChangePlant: (plant: string) => void;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  periodOptions: string[];
  selectedPeriod: string;
  onChangePeriod: (period: string) => void;
  quarterOptions: string[];
  selectedQuarter: string;
  onChangeQuarter: (quarterKey: string) => void;
  scopeSummary: string;
  hasData: boolean;
  onGlobalSearch: (q: string) => void;
  onReload: () => void;
  canPrint: boolean;
  onOpenExport?: () => void;
  reloading: boolean;
  children: ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [searchText, setSearchText] = useState('');

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return;
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      event.preventDefault();
      inputRef.current?.focus();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    onGlobalSearch(searchText.trim());
  }

  const activeNavId = route === 'asset-detail' ? 'assets' : route;
  const singleCompany = companies.length === 1 ? companies[0]! : null;
  const showScopeBar = companies.length > 0 || periodOptions.length > 0;

  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">
        Bỏ qua tới nội dung
      </a>

      <aside className="sidebar no-print">
        <div className="sidebar-brand">
          <img src="./casla-logo-white-compact.svg" alt="Casla" width={118} height={38} />
          <span>Cổng tra cứu tài sản</span>
        </div>

        <nav className="nav" aria-label="Điều hướng chính">
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.label}>
              <span className="nav-label">{group.label}</span>
              {group.items.filter(item => canPrint || item.id !== 'labels').map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="nav-link"
                    aria-current={activeNavId === item.id ? 'page' : undefined}
                    onClick={() => onNavigate(item.id)}
                  >
                    <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-account">
          <span className="avatar" aria-hidden="true">
            {initials(user.name)}
          </span>
          <div className="sidebar-account-copy">
            <strong>{user.name}</strong>
            <span className="mono">{user.identifier}</span>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onLogout}
            aria-label="Đăng xuất"
            title="Đăng xuất"
          >
            <LogOut size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      </aside>

      <div className="main">
        <nav className="mobile-rail no-print" aria-label="Điều hướng di động">
          <img src="./casla-mark.svg" alt="Casla" />
          {NAV_GROUPS.flatMap((g) => g.items).filter(item => canPrint || item.id !== 'labels').map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className="nav-link"
                aria-current={activeNavId === item.id ? 'page' : undefined}
                onClick={() => onNavigate(item.id)}
              >
                <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <header className="topbar no-print">
          <nav className="crumbs" aria-label="Breadcrumb">
            <span>CASLA</span>
            <ChevronRight size={14} aria-hidden="true" />
            {route === 'asset-detail' && detailCrumb ? (
              <>
                <button type="button" className="crumb-link" onClick={() => onNavigate('assets')}>
                  Danh sách tài sản
                </button>
                <ChevronRight size={14} aria-hidden="true" />
                <strong className="mono">{detailCrumb}</strong>
              </>
            ) : (
              <strong>{ROUTE_LABEL[route]}</strong>
            )}
          </nav>

          <div className="topbar-right">
            {hasData && onOpenExport ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={onOpenExport}
                title="Xuất báo cáo theo kỳ, quý, năm hoặc khoảng kỳ"
              >
                <Download size={15} aria-hidden="true" />
                <span>Xuất báo cáo</span>
              </button>
            ) : null}

            <button
              type="button"
              className="btn btn-sm"
              onClick={onReload}
              disabled={reloading}
              aria-label="Tải lại dữ liệu"
              title="Tải lại dữ liệu"
            >
              <RefreshCw size={15} aria-hidden="true" />
            </button>

            <form onSubmit={handleSearch} role="search" className="global-search">
              <Search size={16} aria-hidden="true" />
              <input
                ref={inputRef}
                type="search"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Tìm mã hoặc tên tài sản…"
                aria-label="Tìm kiếm tài sản toàn cục"
                autoComplete="off"
                enterKeyHint="search"
              />
              <kbd aria-hidden="true">/</kbd>
            </form>
          </div>
        </header>

        {showScopeBar ? (
          <div className="scope-bar no-print" role="region" aria-label="Phạm vi công ty và kỳ xem dữ liệu">
            <div className="scope-bar-group">
              {singleCompany ? (
                <span className="scope-pill" title="Công ty được phân quyền">
                  <Building2 size={14} aria-hidden="true" />
                  <span>
                    {singleCompany.company_code} · {singleCompany.company_name}
                  </span>
                </span>
              ) : (
                <label className="scope-field">
                  <span className="sr-only">Chọn công ty</span>
                  <Building2 size={14} aria-hidden="true" />
                  <select
                    className="scope-select"
                    aria-label="Chọn công ty"
                    value={selectedCompany}
                    onChange={(event) => onChangeCompany(event.target.value)}
                  >
                    <option value="ALL">Tất cả công ty ({companies.length})</option>
                    {companies.map((c) => (
                      <option key={c.company_code} value={c.company_code}>
                        {c.company_code} — {c.company_name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {availablePlants.length > 0 ? (
                <label className="scope-field">
                  <span className="sr-only">Chọn nhà máy</span>
                  <Factory size={14} aria-hidden="true" />
                  <select
                    className="scope-select"
                    aria-label="Chọn nhà máy"
                    value={selectedPlant}
                    onChange={(event) => onChangePlant(event.target.value)}
                  >
                    {availablePlants.length > 1 ? (
                      <option value="ALL">Tất cả nhà máy ({availablePlants.length})</option>
                    ) : null}
                    {availablePlants.map((p) => (
                      <option key={p.plant} value={p.plant}>
                        {p.plant} · {p.plant_name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>

            <div className="scope-bar-group">
              <nav className="seg scope-mode-seg" aria-label="Chế độ xem thời gian">
                <button
                  type="button"
                  aria-current={viewMode === 'period' ? 'true' : undefined}
                  onClick={() => onChangeViewMode('period')}
                >
                  Theo kỳ
                </button>
                <button
                  type="button"
                  aria-current={viewMode === 'quarter' ? 'true' : undefined}
                  onClick={() => onChangeViewMode('quarter')}
                >
                  Theo quý
                </button>
              </nav>

              {viewMode === 'period' && periodOptions.length > 0 ? (
                <select
                  className="scope-select scope-select-time"
                  aria-label="Chọn kỳ báo cáo"
                  value={selectedPeriod}
                  onChange={(event) => onChangePeriod(event.target.value)}
                >
                  {periodOptions.map((code) => (
                    <option key={code} value={code}>
                      Kỳ {formatPeriod(code)}
                    </option>
                  ))}
                </select>
              ) : null}

              {viewMode === 'quarter' && quarterOptions.length > 0 ? (
                <select
                  className="scope-select scope-select-time"
                  aria-label="Chọn quý báo cáo"
                  value={selectedQuarter}
                  onChange={(event) => onChangeQuarter(event.target.value)}
                >
                  {quarterOptions.map((qk) => (
                    <option key={qk} value={qk}>
                      {formatQuarterKey(qk)}
                    </option>
                  ))}
                </select>
              ) : null}

              {scopeSummary ? <span className="scope-meta">{scopeSummary}</span> : null}
            </div>
          </div>
        ) : null}

        <main id="main-content" className="content">
          {children}
        </main>
      </div>
    </div>
  );
}
