import { AssetEditor, type AssetEdit } from './components/AssetEditor';
import { ReportsPage } from './pages/ReportsPage';
import { ArrowLeft, CalendarRange, CircleAlert, PackageSearch } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TransferDialog } from './components/TransferDialog';
import { ExportReportModal } from './components/ExportReportModal';
import { Layout, type Route, type ViewMode } from './components/Layout';
import { LoginView } from './components/LoginView';
import { PrintLabelsModal } from './components/PrintLabelsModal';
import {
  ApiError,
  type AssetMediaMap,
  type CompanyGroup,
  type ExportScope,
  type PeriodSummary,
  type User,
  getAssetMedia,
  getBookData,
  getPeriods,
  checkPrint,
  getReportRecords,
  hasStoredSession,
  logout,
  onSessionEnded,
  refreshSession,
} from './lib/api';
import {
  type AssetViewModel,
  type CountRecord,
  computeDashboard,
  formatPeriod,
  formatQuarterKey,
  mergeMultiPeriodAssets,
  parseBookSheet,
  parseCountSheet,
  quarterKey,
  toYearMonth,
} from './lib/assets';
import { AssetDetailPage } from './pages/AssetDetailPage';
import { type AssetFilter, AssetsPage } from './pages/AssetsPage';
import { DashboardPage } from './pages/DashboardPage';
import { DepartmentsPage } from './pages/DepartmentsPage';
import { PeriodsPage } from './pages/PeriodsPage';
import { RecordsPage } from './pages/RecordsPage';

type Phase =
  | { kind: 'loading' }
  | { kind: 'signedOut'; notice: string | null }
  | { kind: 'changePassword'; user: User }
  | { kind: 'signedIn'; user: User };

export function sessionPhase(user: User): Phase {
  return user.must_change_password ? { kind: 'changePassword', user } : { kind: 'signedIn', user };
}

const BACK_LABEL: Record<Exclude<Route, 'asset-detail'>, string> = {
  dashboard: 'Quay lại Tổng quan',
  assets: 'Quay lại danh sách tài sản',
  labels: 'Quay lại in tem QR',
  reports: 'Quay lại báo cáo',
  records: 'Quay lại lịch sử kiểm kê',
  departments: 'Quay lại bộ phận sử dụng',
  periods: 'Quay lại nhà máy & kỳ',
};

const EMPTY_FILTER: AssetFilter = {};

export default function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [route, setRoute] = useState<Route>(() => window.location.hash === '#labels' ? 'labels' : 'dashboard');
  const [previousRoute, setPreviousRoute] = useState<Exclude<Route, 'asset-detail'>>('assets');

  const [rights, setRights] = useState<string[]>([]);
  const canPrint = rights.includes('print');
  const canExport = rights.includes('export');
  const canTransfer = rights.includes('transfer');
  const [companies, setCompanies] = useState<CompanyGroup[]>([]);
  const [periods, setPeriods] = useState<PeriodSummary[]>([]);

  const [selectedCompany, setSelectedCompany] = useState('ALL');
  const [selectedPlant, setSelectedPlant] = useState('ALL');
  const [viewMode, setViewMode] = useState<ViewMode>('period');
  const [selectedPeriod, setSelectedPeriod] = useState('');
  const [selectedQuarter, setSelectedQuarter] = useState('');

  const [assets, setAssets] = useState<AssetViewModel[]>([]);
  const [countRows, setCountRows] = useState<CountRecord[]>([]);
  const [media, setMedia] = useState<AssetMediaMap>({});
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [assetFilter, setAssetFilter] = useState<AssetFilter>({});
  const [selectedAssetKey, setSelectedAssetKey] = useState<string | null>(null);
  const [edit, setEdit] = useState<AssetEdit | null>(null);
  const [transfer, setTransfer] = useState<AssetViewModel[]>([]);
  const [versions, setVersions] = useState<Record<string, number>>({});
  const [printAssets, setPrintAssets] = useState<AssetViewModel[]>([]);
  const [exportState, setExportState] = useState<{
    open: boolean;
    scope: ExportScope;
    company?: string;
    plant?: string;
    period?: string;
    quarter?: string;
  }>({
    open: false,
    scope: 'period',
  });

  const loadSeqRef = useRef(0);
  const periodSeq = useRef(0);

  useEffect(() => {
    const off = onSessionEnded(() =>
      setPhase((curr) =>
        curr.kind === 'signedOut'
          ? curr
          : { kind: 'signedOut', notice: curr.kind === 'signedIn' ? 'Phiên đăng nhập đã kết thúc.' : null },
      ),
    );
    if (!hasStoredSession()) {
      setPhase({ kind: 'signedOut', notice: null });
    } else {
      refreshSession()
        .then((user) => setPhase(sessionPhase(user)))
        .catch((err) => {
          if (err instanceof ApiError && err.code === 'session_invalid') return;
          setPhase({ kind: 'signedOut', notice: 'Không thể kết nối máy chủ.' });
        });
    }
    return off;
  }, []);

  const loadPeriods = useCallback(async () => {
    const seq = ++periodSeq.current;
    setDataLoading(true);
    setDataError(null);
    try {
      const { periods: list, companies: comps, rights } = await getPeriods();
      if (seq !== periodSeq.current) return;
      setRights(rights);
      setPrintAssets([]);
      setEdit(null);
      setTransfer([]);
      setExportState(prev => ({ ...prev, open: false }));
      void getAssetMedia().then(rows => { if (seq === periodSeq.current) setMedia(rows); }).catch(() => {});
      if (!rights.includes('print')) setRoute(prev => prev === 'labels' ? 'assets' : prev);
      setPeriods(list);
      setCompanies(comps);

      setSelectedCompany((prev) => {
        if (comps.length === 1) return comps[0]!.company_code;
        if (prev !== 'ALL' && comps.some((c) => c.company_code === prev)) return prev;
        return 'ALL';
      });
    } catch (error) {
      if (seq !== periodSeq.current) return;
      setCompanies([]);
      setPeriods([]);
      setRights([]);
      setDataError(error instanceof Error ? error.message : 'Không tải được danh sách kỳ kiểm kê.');
    } finally {
      if (seq === periodSeq.current) setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    if (phase.kind === 'signedIn') {
      void loadPeriods();
    } else {
      ++periodSeq.current;
      ++loadSeqRef.current;
      setSelectedAssetKey(null);
      setAssetFilter(EMPTY_FILTER);
      setSelectedCompany('ALL');
      setSelectedPlant('ALL');
      if (phase.kind === 'signedOut') setRoute(window.location.hash === '#labels' ? 'labels' : 'dashboard');
      setCompanies([]);
      setPeriods([]);
      setAssets([]);
      setCountRows([]);
      setRights([]);
      setMedia({});
      setPrintAssets([]);
      setEdit(null);
      setTransfer([]);
      setExportState(prev => ({ ...prev, open: false }));
    }
  }, [phase.kind, loadPeriods]);

  const availablePlants = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of companies) {
      if (selectedCompany !== 'ALL' && c.company_code !== selectedCompany) continue;
      for (const p of c.plants) map.set(p.plant, p.plant_name);
    }
    if (map.size === 0) {
      for (const p of periods) {
        if (selectedCompany !== 'ALL' && p.company_code !== selectedCompany) continue;
        map.set(p.plant, p.plant_name);
      }
    }
    return [...map.entries()]
      .map(([plant, plant_name]) => ({ plant, plant_name }))
      .sort((a, b) => a.plant.localeCompare(b.plant));
  }, [companies, periods, selectedCompany]);

  useEffect(() => {
    setSelectedPlant((prev) => {
      if (availablePlants.length === 1) return availablePlants[0]!.plant;
      if (prev === 'ALL' || availablePlants.some((p) => p.plant === prev)) return prev;
      return 'ALL';
    });
  }, [availablePlants]);

  const scopedPeriods = useMemo(
    () =>
      periods.filter((p) => {
        if (selectedCompany !== 'ALL' && p.company_code !== selectedCompany) return false;
        if (selectedPlant !== 'ALL' && p.plant !== selectedPlant) return false;
        return true;
      }),
    [periods, selectedCompany, selectedPlant],
  );

  const periodOptions = useMemo(
    () => [...new Set(scopedPeriods.map((p) => p.period))].sort((a, b) => toYearMonth(b) - toYearMonth(a)),
    [scopedPeriods],
  );

  const quarterOptions = useMemo(
    () => [...new Set(scopedPeriods.map((p) => quarterKey(p.period)))].sort((a, b) => b.localeCompare(a)),
    [scopedPeriods],
  );

  useEffect(() => {
    setSelectedPeriod((prev) => {
      if (prev && periodOptions.includes(prev)) return prev;
      return periodOptions[0] ?? '';
    });
  }, [periodOptions]);

  useEffect(() => {
    setSelectedQuarter((prev) => {
      if (prev && quarterOptions.includes(prev)) return prev;
      return quarterOptions[0] ?? '';
    });
  }, [quarterOptions]);

  const matchingPeriods = useMemo(
    () =>
      scopedPeriods.filter((p) => {
        if (viewMode === 'period') return Boolean(selectedPeriod) && p.period === selectedPeriod;
        return Boolean(selectedQuarter) && quarterKey(p.period) === selectedQuarter;
      }),
    [scopedPeriods, viewMode, selectedPeriod, selectedQuarter],
  );

  const activeKeys = useMemo(
    () => new Set(matchingPeriods.map((p) => `${p.plant}-${p.period}`)),
    [matchingPeriods],
  );

  const loadScopeData = useCallback(async (targets: PeriodSummary[]) => {
    const seq = ++loadSeqRef.current;
    if (targets.length === 0) {
      setAssets([]);
      setVersions({});
      setCountRows([]);
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    setDataError(null);
    try {
      const snapshots = await Promise.all(
        targets.map(async (p) => {
          const [bookValues, recordValues] = await Promise.all([
            getBookData(p.plant, p.period),
            getReportRecords(p.plant, p.period),
          ]);
          return {
            plant: p.plant,
            plantName: p.plant_name,
            companyCode: p.company_code,
            companyName: p.company_name,
            period: p.period,
            version: bookValues.version,
            archived: bookValues.archived,
            bookRows: parseBookSheet(bookValues.values),
            countRows: parseCountSheet(recordValues),
          };
        }),
      );
      if (seq !== loadSeqRef.current) return;
      const merged = mergeMultiPeriodAssets(snapshots);
      setVersions(Object.fromEntries(snapshots.flatMap(s => s.version ? [[`${s.plant}-${s.period}`, s.version]] : [])));
      setAssets(merged.assets);
      setCountRows(merged.countRows);
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      setDataError(error instanceof Error ? error.message : 'Không tải được dữ liệu tài sản.');
    } finally {
      if (seq === loadSeqRef.current) setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    if (phase.kind === 'signedIn') {
      void loadScopeData(matchingPeriods);
    }
  }, [phase.kind, matchingPeriods, loadScopeData]);

  const stats = useMemo(() => computeDashboard(assets, countRows), [assets, countRows]);

  const selectedAsset = useMemo(
    () => (selectedAssetKey ? (assets.find((a) => a.key === selectedAssetKey) ?? null) : null),
    [assets, selectedAssetKey],
  );

  const scopeTitle = useMemo(() => {
    const companyObj = companies.find((c) => c.company_code === selectedCompany);
    const companyLabel =
      selectedCompany === 'ALL'
        ? `Tất cả công ty (${companies.length})`
        : `${companyObj?.company_code ?? selectedCompany}${companyObj?.company_name ? ` · ${companyObj.company_name}` : ''}`;

    const plantObj = availablePlants.find((p) => p.plant === selectedPlant);
    const plantLabel =
      selectedPlant === 'ALL'
        ? `Tất cả nhà máy (${availablePlants.length})`
        : `${plantObj?.plant ?? selectedPlant}${plantObj?.plant_name ? ` (${plantObj.plant_name})` : ''}`;

    const includedPeriods = [...new Set(matchingPeriods.map((p) => p.period))].sort(
      (a, b) => toYearMonth(a) - toYearMonth(b),
    );
    const timeLabel =
      viewMode === 'period'
        ? selectedPeriod
          ? `Kỳ ${formatPeriod(selectedPeriod)}`
          : 'Chưa chọn kỳ'
        : selectedQuarter
          ? `${formatQuarterKey(selectedQuarter)}${includedPeriods.length > 0 ? ` (${includedPeriods.map(formatPeriod).join(', ')})` : ''}`
          : 'Chưa chọn quý';

    return `${companyLabel} · ${plantLabel} · ${timeLabel}`;
  }, [companies, selectedCompany, availablePlants, selectedPlant, viewMode, selectedPeriod, selectedQuarter, matchingPeriods]);

  const scopeSummary = useMemo(() => {
    if (matchingPeriods.length === 0) return '';
    const plantCount = new Set(matchingPeriods.map((p) => p.plant)).size;
    const periodCount = new Set(matchingPeriods.map((p) => p.period)).size;
    return `${plantCount} nhà máy · ${periodCount} kỳ`;
  }, [matchingPeriods]);

  const isMultiScope = viewMode === 'quarter' || new Set(matchingPeriods.map((p) => p.plant)).size > 1;

  if (phase.kind === 'loading') {
    return (
      <main className="content">
        <p className="cell-muted">Đang tải…</p>
      </main>
    );
  }

  if (phase.kind === 'signedOut' || phase.kind === 'changePassword') {
    return <LoginView key={phase.kind} notice={phase.kind === 'signedOut' ? phase.notice : null}
      user={phase.kind === 'changePassword' ? phase.user : undefined}
      onSignedIn={(user) => setPhase(sessionPhase(user))} />;
  }

  function navigateTo(next: Exclude<Route, 'asset-detail'>) {
    setRoute(next);
  }

  function openAssets(filter: AssetFilter = {}) {
    setAssetFilter({ q: '', state: 'ALL', dept: '', doc: '', semantic: '', ...filter });
    setRoute('assets');
  }

  function openAssetDetail(asset: AssetViewModel, from?: Exclude<Route, 'asset-detail'>) {
    if (from) setPreviousRoute(from);
    else if (route !== 'asset-detail') setPreviousRoute(route);
    setSelectedAssetKey(asset.key);
    setRoute('asset-detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function print(items: AssetViewModel[], type: 'print' | 'export' = 'print', preview = true) {
    const seq = periodSeq.current;
    try {
      await checkPrint(type, items.map(a => a.plant ?? ''));
      if (seq !== periodSeq.current) return;
      if (type === 'print' && preview) setPrintAssets(items);
      else window.print();
    } catch (error) {
      if (seq !== periodSeq.current) return;
      setPrintAssets([]);
      setDataError(error instanceof Error ? error.message : 'Không thể xác nhận quyền in.');
    }
  }

  function openExport(scope: ExportScope, period?: PeriodSummary) {
    setExportState({
      open: true,
      scope,
      company: period ? period.company_code : selectedCompany,
      plant: period ? period.plant : selectedPlant,
      period: period ? period.period : selectedPeriod || undefined,
      quarter: selectedQuarter || undefined,
    });
  }

  return (
    <>
      <Layout canPrint={canPrint}
        route={route}
        onNavigate={navigateTo}
        detailCrumb={selectedAsset?.assetCode ?? null}
        user={phase.user}
        onLogout={() => void logout()}
        companies={companies}
        selectedCompany={selectedCompany}
        onChangeCompany={(code) => {
          setSelectedCompany(code);
          setSelectedPlant('ALL');
        }}
        availablePlants={availablePlants}
        selectedPlant={selectedPlant}
        onChangePlant={setSelectedPlant}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        periodOptions={periodOptions}
        selectedPeriod={selectedPeriod}
        onChangePeriod={setSelectedPeriod}
        quarterOptions={quarterOptions}
        selectedQuarter={selectedQuarter}
        onChangeQuarter={setSelectedQuarter}
        scopeSummary={scopeSummary}
        hasData={periods.length > 0}
        onGlobalSearch={(q) => openAssets({ q, state: 'ALL' })}
        onReload={() => {
          void loadPeriods();
        }}
        onOpenExport={canExport ? () => openExport(viewMode === 'quarter' ? 'quarter' : 'period') : undefined}
        reloading={dataLoading}
      >
        {dataError ? (
          <div className="notice notice-error error-banner" role="alert">
            <CircleAlert size={17} aria-hidden="true" />
            <span>{dataError}</span>
          </div>
        ) : null}

        {route === 'periods' ? (
          <PeriodsPage
            periods={periods}
            activeKeys={activeKeys}
            onSelectPeriod={(p) => {
              setSelectedCompany(p.company_code);
              setSelectedPlant(p.plant);
              setViewMode('period');
              setSelectedPeriod(p.period);
              setRoute('dashboard');
            }}
            onOpenExport={canExport ? openExport : undefined}
          />
        ) : dataError ? null : route === 'asset-detail' && !dataLoading ? (
          selectedAsset ? (
            <AssetDetailPage
              asset={selectedAsset}
              mediaItem={media[selectedAsset.assetCode]}
              backLabel={BACK_LABEL[previousRoute]}
              onBack={() => setRoute(previousRoute)}
              rights={rights}
              onEdit={!selectedAsset.outOfDocument ? operation => setEdit({ operation, asset: selectedAsset }) : undefined}
              onTransfer={canTransfer && !selectedAsset.outOfDocument ? () => setTransfer([selectedAsset]) : undefined}
              onPrintSingle={canPrint ? asset => void print([asset]) : undefined}
              showPeriodMeta={isMultiScope}
            />
          ) : (
            <section className="page">
              <button type="button" className="back-link" onClick={() => setRoute('assets')}>
                <ArrowLeft size={15} aria-hidden="true" />
                Quay lại danh sách tài sản
              </button>
              <div className="surface">
                <div className="empty">
                  <span className="empty-icon">
                    <PackageSearch size={20} aria-hidden="true" />
                  </span>
                  <strong>Không tìm thấy tài sản trong phạm vi đã chọn</strong>
                  <p>Tài sản này không thuộc công ty, nhà máy hoặc kỳ/quý đang xem.</p>
                </div>
              </div>
            </section>
          )
        ) : matchingPeriods.length === 0 ? (
          <section className="page">
            {dataLoading ? (
              <div className="skeleton-stack" aria-label="Đang tải dữ liệu">
                <div className="skeleton-line skeleton-line-lg" />
                <div className="skeleton-card" />
                <div className="two-col">
                  <div className="skeleton-card" />
                  <div className="skeleton-card" />
                </div>
              </div>
            ) : (
              <div className="surface">
                <div className="empty">
                  <span className="empty-icon">
                    <CalendarRange size={20} aria-hidden="true" />
                  </span>
                  <strong>{rights.includes('view_all') ? 'Chưa có kỳ kiểm kê nào' : 'Chưa có tài sản nào đứng tên bạn hoặc nhân viên bạn phụ trách'}</strong>
                  <p>{rights.includes('view_all')
                    ? 'Hãy tải dữ liệu danh mục và dữ liệu kiểm kê trên trang quản trị để xem danh sách tài sản.'
                    : 'Liên hệ bộ phận quản lý tài sản của nhà máy nếu bạn đang giữ thiết bị mà chưa được ghi tên.'}</p>
                </div>
              </div>
            )}
          </section>
        ) : dataLoading ? (
          <section className="page">
            <div className="skeleton-stack" aria-label="Đang tải tài sản">
              <div className="skeleton-line skeleton-line-lg" />
              <div className="skeleton-card" />
              <div className="two-col">
                <div className="skeleton-card" />
                <div className="skeleton-card" />
              </div>
            </div>
          </section>
        ) : route === 'reports' ? (
          <ReportsPage onPrint={canExport ? () => void print(assets, 'export') : undefined} assets={assets} scopeTitle={scopeTitle} onSelect={(asset) => openAssetDetail(asset, 'reports')} />
        ) : route === 'dashboard' ? (
          <DashboardPage
            scopeTitle={scopeTitle}
            isMultiScope={isMultiScope}
            stats={stats}
            onOpenAssets={openAssets}
            onOpenExport={canExport ? () => openExport(viewMode === 'quarter' ? 'quarter' : 'period') : undefined}
            onSelectAssetByCode={(code, doc, plant) => {
              const found =
                assets.find((a) => a.assetCode === code && a.document === doc && (!plant || a.plant === plant)) ??
                assets.find((a) => a.assetCode === code && (!plant || a.plant === plant)) ??
                assets.find((a) => a.assetCode === code);
              if (found) openAssetDetail(found, 'dashboard');
            }}
          />
        ) : route === 'assets' || route === 'labels' ? (
          <AssetsPage
            key={route + [...activeKeys].join(',')}
            labels={canPrint && route === 'labels'}
            onCreate={rights.includes('create') && Object.keys(versions).length ? () => setEdit({ operation: 'create' }) : undefined}
            assets={assets}
            media={media}
            initialFilter={route === 'labels' ? EMPTY_FILTER : assetFilter}
            showScopeColumn={isMultiScope}
            onSelectAsset={(asset) => openAssetDetail(asset, route)}
            onPrintAssets={canPrint ? items => void print(items) : undefined}
            onTransfer={canTransfer ? setTransfer : undefined}
          />
        ) : route === 'records' ? (
          <RecordsPage records={countRows} showScopeColumn={isMultiScope} />
        ) : (
          <DepartmentsPage
            departments={stats.byDepartment}
            onSelectDept={(dept) => openAssets({ dept, state: 'ALL' })}
          />
        )}
      </Layout>

      {edit && rights.includes(edit.operation) && (
        <AssetEditor edit={edit} canAssign={rights.includes('view_all')} periods={matchingPeriods} versions={versions} onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            if (edit.operation === 'create' || edit.operation === 'archive') openAssets();
            void loadPeriods();
          }} />
      )}
      {canTransfer && transfer.length > 0 && (
        <TransferDialog assets={transfer} versions={versions} onClose={() => setTransfer([])}
          onSaved={() => { setTransfer([]); void loadPeriods(); }} />
      )}
      {canPrint && <PrintLabelsModal onPrint={() => void print(printAssets, 'print', false)} assets={printAssets} onClose={() => setPrintAssets([])} />}
      {canExport && exportState.open ? (
        <ExportReportModal
          open
          companies={companies}
          periods={periods}
          initialCompany={exportState.company ?? selectedCompany}
          initialPlant={exportState.plant ?? selectedPlant}
          initialScope={exportState.scope}
          initialPeriod={exportState.period ?? selectedPeriod}
          initialQuarter={exportState.quarter ?? selectedQuarter}
          onClose={() => setExportState((prev) => ({ ...prev, open: false }))}
        />
      ) : null}
    </>
  );
}
