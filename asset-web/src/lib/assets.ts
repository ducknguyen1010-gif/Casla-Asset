import qrcode from 'qrcode-generator';

export type SemanticStatus = 'IN_USE' | 'AVAILABLE' | 'MAINTENANCE' | 'LOST' | 'DISPOSED';
export type InventoryState = 'MATCHED' | 'UNCOUNTED' | 'DIFF' | 'EXTRA';

export interface BookAsset {
  holder?: string;
  usedBy?: string;
  statusAt?: string;
  inServiceDate?: string;
  document: string;
  departmentCode: string;
  departmentName: string;
  assetCode: string;
  assetName: string;
  unit: string;
  bookQuantity: number;
  statusCode: string;
  statusName: string;
  statusLabel: string;
}

export interface CountRecord {
  stt: number;
  document: string;
  departmentCode: string;
  departmentName: string;
  assetCode: string;
  assetName: string;
  unit: string;
  bookQuantity: number;
  countedQuantity: number;
  difference: number;
  statusLabel: string;
  statusCode: string;
  statusName: string;
  note: string;
  deleted: boolean;
  performedAt: string;
  syncedAt: string;
  device: string;
  transactionId: string;
  taker: string;
  deletedAt: string;
  deletedDevice: string;
  deletedBy: string;
  plant?: string;
  plantName?: string;
  companyCode?: string;
  companyName?: string;
  period?: string;
}

export interface AssetViewModel {
  holder?: string;
  usedBy?: string;
  statusAt?: string;
  inServiceDate?: string;
  key: string;
  document: string;
  assetCode: string;
  assetName: string;
  departmentCode: string;
  departmentName: string;
  unit: string;
  bookQuantity: number;
  countedQuantity: number;
  difference: number;
  scanCount: number;
  outOfDocument: boolean;
  bookStatus: string;
  latestStatus: string;
  semanticStatus: SemanticStatus;
  inventoryState: InventoryState;
  latestTaker: string;
  latestDevice: string;
  latestTime: string;
  records: CountRecord[];
  plant?: string;
  plantName?: string;
  companyCode?: string;
  companyName?: string;
  period?: string;
}

export interface PeriodSnapshot {
  archived?: [string, string][];
  plant: string;
  plantName: string;
  companyCode: string;
  companyName: string;
  period: string;
  bookRows: BookAsset[];
  countRows: CountRecord[];
}

export interface DistributionRow {
  key: string;
  label: string;
  count: number;
  counted: number;
}

export interface DashboardStats {
  totalBookAssets: number;
  totalAssets: number;
  totalBookQuantity: number;
  totalCountedQuantity: number;
  countedAssets: number;
  matchedAssets: number;
  uncountedAssets: number;
  diffAssets: number;
  extraAssets: number;
  issueAssets: number;
  progressPercent: number;
  departmentCount: number;
  documentCount: number;
  stateBreakdown: { state: InventoryState; label: string; semantic: SemanticStatus; count: number }[];
  statusBreakdown: { semantic: SemanticStatus; label: string; count: number }[];
  byDepartment: DistributionRow[];
  byDocument: DistributionRow[];
  recentScans: CountRecord[];
}

export const STATE_META: Record<InventoryState, { label: string; semantic: SemanticStatus }> = {
  MATCHED: { label: 'Đã khớp', semantic: 'AVAILABLE' },
  UNCOUNTED: { label: 'Chưa kiểm kê', semantic: 'IN_USE' },
  DIFF: { label: 'Chênh lệch', semantic: 'MAINTENANCE' },
  EXTRA: { label: 'Ngoài chứng từ', semantic: 'LOST' },
};

export const SEMANTIC_LABEL: Record<SemanticStatus, string> = {
  IN_USE: 'Đang sử dụng',
  AVAILABLE: 'Sẵn sàng / Khớp',
  MAINTENANCE: 'Hỏng / Bảo trì',
  LOST: 'Thất lạc / Ngoài CT',
  DISPOSED: 'Hủy phế / Thanh lý',
};

/** Vietnamese diacritic-insensitive normalization (matches QLTS asset-table). */
export const plain = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

export const formatPeriod = (period: string): string =>
  period.length === 4 ? `${period.slice(0, 2)}/20${period.slice(2)}` : period;

export function toYearMonth(period: string): number {
  if (period.length !== 4) return 0;
  const mm = Number(period.slice(0, 2));
  const yy = Number(period.slice(2));
  if (!Number.isFinite(mm) || !Number.isFinite(yy)) return 0;
  return (2000 + yy) * 100 + mm;
}

export function quarterOfPeriod(period: string): number {
  const mm = Number(period.slice(0, 2)) || 1;
  return Math.floor((mm - 1) / 3) + 1;
}

export function yearOfPeriod(period: string): number {
  return period.length === 4 ? 2000 + Number(period.slice(2)) : new Date().getFullYear();
}

export function quarterKey(period: string): string {
  return `${yearOfPeriod(period)}-Q${quarterOfPeriod(period)}`;
}

export function formatQuarterKey(key: string): string {
  const match = /^(\d{4})-Q([1-4])$/.exec(key);
  if (!match) return key;
  return `Quý ${match[2]}/${match[1]}`;
}

const cellText = (cell: unknown): string => {
  if (cell === null || cell === undefined) return '';
  return String(cell).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
};

const cellNumber = (cell: unknown): number => {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : 0;
  const parsed = Number(cellText(cell).replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : 0;
};

export function splitStatus(cell: unknown): { code: string; name: string; label: string } {
  const text = cellText(cell);
  if (!text) return { code: '', name: '', label: '' };
  const dash = text.indexOf('-');
  if (dash < 0) {
    const code = /^\d$/.test(text) ? `0${text}` : text;
    return { code, name: '', label: text };
  }
  let code = text.slice(0, dash).trim();
  if (/^\d$/.test(code)) code = `0${code}`;
  const name = text.slice(dash + 1).trim();
  return { code, name, label: name ? `${code} - ${name}` : code };
}

export function mapSemanticStatus(statusLabel: string): SemanticStatus {
  const normalized = plain(statusLabel);
  if (!normalized) return 'AVAILABLE';
  if (normalized.includes('thanh ly') || /\bhuy\b/.test(normalized) || normalized.includes('xoa')) return 'DISPOSED';
  if (normalized.includes('mat') || normalized.includes('that lac') || normalized.includes('khong tim')) return 'LOST';
  if (normalized.includes('hong') || normalized.includes('sua') || normalized.includes('bao tri')) return 'MAINTENANCE';
  if (normalized.startsWith('01') || normalized.includes('dang su dung')) return 'IN_USE';
  if (normalized.startsWith('02') || normalized.includes('chua su dung') || normalized.includes('san sang')) return 'AVAILABLE';
  return 'IN_USE';
}

export function parseBookSheet(values: unknown[][]): BookAsset[] {
  if (values.length <= 1) return [];
  const column = (title: string) => (values[0] ?? []).findIndex((header, i) => i > 8 && plain(cellText(header)).replace(/^ma nguoi/, 'nguoi') === title);
  const holderIndex = column('nguoi quan ly');
  const userIndex = column('nguoi su dung');
  const statusAtIndex = column('ngay cap nhat trang thai');
  const dateIndex = (values[0] ?? []).findIndex(header => ['ngay dua vao su dung', 'ngay dua vao sd'].includes(plain(cellText(header))));
  const out: BookAsset[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!Array.isArray(row)) continue;
    const document = cellText(row[0]);
    const assetCode = cellText(row[4]);
    if (!document || !assetCode) continue;
    const status = splitStatus(row[8]);
    out.push({
      document,
      departmentCode: cellText(row[2]),
      departmentName: cellText(row[3]),
      assetCode,
      assetName: cellText(row[5]),
      inServiceDate: cellText(row[dateIndex]),
      holder: cellText(row[holderIndex]),
      usedBy: cellText(row[userIndex]),
      statusAt: cellText(row[statusAtIndex]),
      unit: cellText(row[6]),
      bookQuantity: cellNumber(row[7]),
      statusCode: status.code,
      statusName: status.name,
      statusLabel: status.label,
    });
  }
  return out;
}

export function parseCountSheet(values: unknown[][]): CountRecord[] {
  if (values.length <= 1) return [];
  const out: CountRecord[] = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!Array.isArray(row)) continue;
    const assetCode = cellText(row[4]);
    const transactionId = cellText(row[16]);
    if (!assetCode && !transactionId) continue;
    const status = splitStatus(row[10]);
    const deleted = cellText(row[12]).toUpperCase() === 'X';
    out.push({
      stt: cellNumber(row[0]) || i,
      document: cellText(row[1]),
      departmentCode: cellText(row[2]),
      departmentName: cellText(row[3]),
      assetCode,
      assetName: cellText(row[5]),
      unit: cellText(row[6]),
      bookQuantity: cellNumber(row[7]),
      countedQuantity: cellNumber(row[8]),
      difference: cellNumber(row[9]),
      statusLabel: status.label,
      statusCode: status.code,
      statusName: status.name,
      note: cellText(row[11]),
      deleted,
      performedAt: cellText(row[13]),
      syncedAt: cellText(row[14]),
      device: cellText(row[15]),
      transactionId,
      taker: cellText(row[17]),
      deletedAt: cellText(row[18]),
      deletedDevice: cellText(row[19]),
      deletedBy: cellText(row[20]),
    });
  }
  return out;
}

/** The statuses IT moves a device between, as the server accepts them. */
export const isRepairStatus = (name: string) => /\b(dang su dung|sua|huy)\b/.test(plain(name));

/** "dd/MM/yyyy HH:mm:ss" as a sortable text. */
const stampKey = (stamp: string) => stamp.replace(/^(\d\d)\/(\d\d)\/(\d{4})/, '$3$2$1');

const assetKey = (document: string, assetCode: string) => `${document}::${assetCode}`;

export function mergeAssets(bookRows: BookAsset[], countRows: CountRecord[]): AssetViewModel[] {
  const byKey = new Map<string, AssetViewModel>();

  for (const row of bookRows) {
    const key = assetKey(row.document, row.assetCode);
    const existing = byKey.get(key);
    if (existing) {
      existing.bookQuantity += row.bookQuantity;
      continue;
    }
    byKey.set(key, {
      key,
      document: row.document,
      assetCode: row.assetCode,
      assetName: row.assetName,
      inServiceDate: row.inServiceDate,
      holder: row.holder,
      usedBy: row.usedBy,
      statusAt: row.statusAt,
      departmentCode: row.departmentCode,
      departmentName: row.departmentName,
      unit: row.unit,
      bookQuantity: row.bookQuantity,
      countedQuantity: 0,
      difference: -row.bookQuantity,
      scanCount: 0,
      outOfDocument: false,
      bookStatus: row.statusLabel,
      latestStatus: row.statusLabel,
      semanticStatus: mapSemanticStatus(row.statusLabel),
      inventoryState: 'UNCOUNTED',
      latestTaker: '',
      latestDevice: '',
      latestTime: '',
      records: [],
    });
  }

  for (const record of countRows) {
    const key = assetKey(record.document, record.assetCode);
    let item = byKey.get(key);
    if (!item) {
      item = {
        key,
        document: record.document,
        assetCode: record.assetCode,
        assetName: record.assetName,
        departmentCode: record.departmentCode,
        departmentName: record.departmentName,
        unit: record.unit,
        bookQuantity: 0,
        countedQuantity: 0,
        difference: 0,
        scanCount: 0,
        outOfDocument: true,
        bookStatus: '',
        latestStatus: record.statusLabel,
        semanticStatus: mapSemanticStatus(record.statusLabel),
        inventoryState: 'EXTRA',
        latestTaker: '',
        latestDevice: '',
        latestTime: '',
        records: [],
      };
      byKey.set(key, item);
    }
    item.records.push(record);
    if (!record.deleted) {
      item.countedQuantity += record.countedQuantity;
      item.scanCount += 1;
      item.latestStatus = record.statusLabel || item.latestStatus;
      item.latestTaker = record.taker;
      item.latestDevice = record.device;
      item.latestTime = record.performedAt;
      if (!item.assetName && record.assetName) item.assetName = record.assetName;
      if (!item.departmentCode && record.departmentCode) item.departmentCode = record.departmentCode;
      if (!item.departmentName && record.departmentName) item.departmentName = record.departmentName;
      if (!item.unit && record.unit) item.unit = record.unit;
    }
  }

  const out: AssetViewModel[] = [];
  for (const item of byKey.values()) {
    // Deleted-only scans remain in the history, but do not create off-book assets.
    if (item.outOfDocument && !item.scanCount) continue;
    item.records.sort((a, b) => b.stt - a.stt);
    item.difference = item.countedQuantity - item.bookQuantity;
    // A status set on the portal after the last scan is the current one.
    if (item.statusAt && stampKey(item.statusAt) >= stampKey(item.latestTime)) item.latestStatus = item.bookStatus;
    item.semanticStatus = mapSemanticStatus(item.latestStatus || item.bookStatus);
    if (item.outOfDocument) {
      item.inventoryState = 'EXTRA';
    } else if (item.scanCount === 0) {
      item.inventoryState = 'UNCOUNTED';
    } else if (item.difference === 0) {
      item.inventoryState = 'MATCHED';
    } else {
      item.inventoryState = 'DIFF';
    }
    out.push(item);
  }

  return out.sort((a, b) => a.assetCode.localeCompare(b.assetCode) || a.document.localeCompare(b.document));
}

/**
 * Merge snapshots across multiple plants and/or multiple periods (e.g. a quarter).
 * Within the same plant, the latest period's book snapshot and counted state win per
 * `(plant, document, assetCode)` so physical assets are never double-counted across
 * months, while all scan records across the selected scope are preserved in history.
 */
export function mergeMultiPeriodAssets(snapshots: PeriodSnapshot[]): {
  assets: AssetViewModel[];
  countRows: CountRecord[];
} {
  const sortedSnapshots = [...snapshots].sort(
    (a, b) => toYearMonth(a.period) - toYearMonth(b.period) || a.plant.localeCompare(b.plant),
  );

  const byPlant = new Map<string, PeriodSnapshot[]>();
  const allTaggedRecords: CountRecord[] = [];

  for (const snap of sortedSnapshots) {
    const taggedCounts = snap.countRows.map((rec) => ({
      ...rec,
      plant: snap.plant,
      plantName: snap.plantName,
      companyCode: snap.companyCode,
      companyName: snap.companyName,
      period: snap.period,
    }));
    allTaggedRecords.push(...taggedCounts);

    const list = byPlant.get(snap.plant) ?? [];
    list.push({ ...snap, countRows: taggedCounts });
    byPlant.set(snap.plant, list);
  }

  const assets: AssetViewModel[] = [];

  for (const [plant, plantSnapshots] of byPlant.entries()) {
    const latestByAsset = new Map<string, { asset: AssetViewModel; allRecords: CountRecord[] }>();

    for (const snap of plantSnapshots) {
      const archived = new Set(snap.archived?.map(([doc, code]) => assetKey(cellText(doc), cellText(code))));
      for (const key of archived) latestByAsset.delete(key);
      const mergedPeriod = mergeAssets(snap.bookRows, snap.countRows.filter(
        r => !archived.has(assetKey(r.document, r.assetCode)),
      ));

      for (const item of mergedPeriod) {
        const scopedItem: AssetViewModel = {
          ...item,
          key: `${plant}::${item.document}::${item.assetCode}`,
          plant: snap.plant,
          plantName: snap.plantName,
          companyCode: snap.companyCode,
          companyName: snap.companyName,
          period: snap.period,
        };
        const existing = latestByAsset.get(item.key);
        if (!existing) {
          latestByAsset.set(item.key, { asset: scopedItem, allRecords: [...item.records] });
        } else {
          // Newer snapshot overwrites book/state snapshot so we never double-count quantities,
          // while preserving every scan record from earlier periods in the quarter.
          latestByAsset.set(item.key, {
            asset: scopedItem,
            allRecords: [...existing.allRecords, ...item.records],
          });
        }
      }
    }

    for (const entry of latestByAsset.values()) {
      entry.allRecords.sort(
        (a, b) => toYearMonth(b.period ?? '') - toYearMonth(a.period ?? '') || b.stt - a.stt,
      );
      assets.push({
        ...entry.asset,
        records: entry.allRecords,
      });
    }
  }

  assets.sort(
    (a, b) =>
      a.assetCode.localeCompare(b.assetCode) ||
      (a.plant ?? '').localeCompare(b.plant ?? '') ||
      a.document.localeCompare(b.document),
  );
  allTaggedRecords.sort(
    (a, b) =>
      toYearMonth(b.period ?? '') - toYearMonth(a.period ?? '') ||
      (a.plant ?? '').localeCompare(b.plant ?? '') ||
      b.stt - a.stt,
  );

  return { assets, countRows: allTaggedRecords };
}

export function computeDashboard(assets: AssetViewModel[], countRows: CountRecord[]): DashboardStats {
  let totalBookQuantity = 0;
  let totalCountedQuantity = 0;
  let matchedAssets = 0;
  let uncountedAssets = 0;
  let diffAssets = 0;
  let extraAssets = 0;
  let issueAssets = 0;

  const deptMap = new Map<string, DistributionRow>();
  const docMap = new Map<string, DistributionRow>();
  const semanticMap = new Map<SemanticStatus, number>();

  for (const asset of assets) {
    totalBookQuantity += asset.bookQuantity;
    totalCountedQuantity += asset.countedQuantity;
    if (asset.inventoryState === 'MATCHED') matchedAssets++;
    else if (asset.inventoryState === 'UNCOUNTED') uncountedAssets++;
    else if (asset.inventoryState === 'DIFF') diffAssets++;
    else if (asset.inventoryState === 'EXTRA') extraAssets++;

    if (asset.semanticStatus === 'MAINTENANCE' || asset.semanticStatus === 'LOST') issueAssets++;
    semanticMap.set(asset.semanticStatus, (semanticMap.get(asset.semanticStatus) ?? 0) + 1);

    if (asset.outOfDocument) continue;
    const deptKey = asset.departmentCode || 'KHAC';
    const deptLabel = asset.departmentName
      ? `${asset.departmentCode ? `${asset.departmentCode} · ` : ''}${asset.departmentName}`
      : deptKey;
    const deptRow = deptMap.get(deptKey) ?? { key: deptKey, label: deptLabel, count: 0, counted: 0 };
    deptRow.count++;
    if (asset.scanCount > 0) deptRow.counted++;
    deptMap.set(deptKey, deptRow);

    const docKey = asset.document || 'KHAC';
    const docRow = docMap.get(docKey) ?? { key: docKey, label: docKey, count: 0, counted: 0 };
    docRow.count++;
    if (asset.scanCount > 0) docRow.counted++;
    docMap.set(docKey, docRow);
  }

  const totalBookAssets = matchedAssets + uncountedAssets + diffAssets;
  const countedAssets = matchedAssets + diffAssets;
  const progressPercent = totalBookAssets > 0 ? Math.round((countedAssets / totalBookAssets) * 100) : 0;

  const stateBreakdown = (['MATCHED', 'UNCOUNTED', 'DIFF', 'EXTRA'] as const).map((state) => ({
    state,
    label: STATE_META[state].label,
    semantic: STATE_META[state].semantic,
    count:
      state === 'MATCHED'
        ? matchedAssets
        : state === 'UNCOUNTED'
          ? uncountedAssets
          : state === 'DIFF'
            ? diffAssets
            : extraAssets,
  }));

  const statusBreakdown = (['IN_USE', 'AVAILABLE', 'MAINTENANCE', 'LOST', 'DISPOSED'] as const).map((semantic) => ({
    semantic,
    label: SEMANTIC_LABEL[semantic],
    count: semanticMap.get(semantic) ?? 0,
  }));

  const sortDist = (rows: Iterable<DistributionRow>) =>
    [...rows].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const recentScans = [...countRows]
    .sort((a, b) => toYearMonth(b.period ?? '') - toYearMonth(a.period ?? '') || b.stt - a.stt)
    .slice(0, 8);

  return {
    totalBookAssets,
    totalAssets: assets.length,
    totalBookQuantity,
    totalCountedQuantity,
    countedAssets,
    matchedAssets,
    uncountedAssets,
    diffAssets,
    extraAssets,
    issueAssets,
    progressPercent,
    departmentCount: deptMap.size,
    documentCount: docMap.size,
    stateBreakdown,
    statusBreakdown,
    byDepartment: sortDist(deptMap.values()),
    byDocument: sortDist(docMap.values()),
    recentScans,
  };
}

type LabelAsset = Pick<AssetViewModel, 'assetCode' | 'departmentCode' | 'assetName' | 'departmentName' | 'companyCode' | 'inServiceDate'>;

export function qrPayload(asset: LabelAsset): string {
  return [
    `Mã CT: ${cellText(asset.companyCode)}`,
    `Mã TS: ${cellText(asset.assetCode)}`,
    `Tên TS: ${cellText(asset.assetName)}`,
    `Mã BP: ${cellText(asset.departmentCode)}`,
    `BP Sử dụng: ${cellText(asset.departmentName)}`,
    `Ngày đưa vào sử dụng: ${cellText(asset.inServiceDate)}`,
  ].join('\n');
}

qrcode.stringToBytes = text => Array.from(new TextEncoder().encode(text));

export function qrSvgDataUrl(asset: LabelAsset): string {
  const qr = qrcode(0, 'M');
  qr.addData(qrPayload(asset));
  qr.make();
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qr.createSvgTag(4, 16));
}

export function formatDateTime(epochMs: number | null): string {
  if (!epochMs) return '-';
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(epochMs));
}

export const formatNumber = (value: number): string =>
  new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(value);


export function inventoryReports(assets: AssetViewModel[]) {
  const plants = new Map<string, {
    plant: string; company: string; name: string;
    MATCHED: number; DIFF: number; EXTRA: number; UNCOUNTED: number;
  }>();
  const issues: AssetViewModel[] = [];
  for (const asset of assets) {
    const plant = asset.plant ?? '';
    const company = asset.companyCode ?? '';
    const key = JSON.stringify([company, plant]);
    const row = plants.get(key) ?? {
      plant, company, name: asset.plantName ?? '',
      MATCHED: 0, DIFF: 0, EXTRA: 0, UNCOUNTED: 0,
    };
    row[asset.inventoryState]++;
    plants.set(key, row);
    if (asset.inventoryState !== 'MATCHED') issues.push(asset);
  }
  const progress = Array.from(plants.values(), row => {
    const counted = row.MATCHED + row.DIFF;
    const total = counted + row.UNCOUNTED;
    return { ...row, counted, total, percent: total ? Math.round(counted * 100 / total) : null };
  });
  return { progress, issues };
}
