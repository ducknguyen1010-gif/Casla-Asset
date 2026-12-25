import 'dotenv/config';
import { validateBookValues } from '../src/inventory/books';
import type { InventoryRecord } from '../src/inventory/records';
import { loadConfig } from '../src/lib/config';
import { hashPassword } from '../src/lib/password';
import { SupabaseStore } from '../src/lib/store';

const BOOK_HEADER = [
  'Chứng từ kiểm kê',
  'Kỳ',
  'Mã BP sử dụng',
  'BP sử dụng',
  'Mã Tài Sản',
  'Tên tài sản',
  'ĐVT',
  'SL sổ sách',
  'Trạng thái',
];

interface MockAsset {
  doc: string;
  deptCode: string;
  deptName: string;
  code: string;
  name: string;
  unit: string;
  qty: number;
  status: string;
  image: string;
  caption: string;
}

const PLANT_6711_ASSETS: MockAsset[] = [
  { doc: 'KK-6711-01', deptCode: 'SX01', deptName: 'Xưởng CNC & Gia công', code: 'TS-CNC-001', name: 'Máy phay CNC 5 trục Makino', unit: 'Máy', qty: 2, status: '01 - Đang sử dụng', image: '/asset-images/cnc-machine.jpg', caption: 'Máy phay CNC khu gia công chính' },
  { doc: 'KK-6711-01', deptCode: 'SX01', deptName: 'Xưởng CNC & Gia công', code: 'TS-CMP-002', name: 'Máy nén khí trục vít Atlas Copco', unit: 'Máy', qty: 1, status: '01 - Đang sử dụng', image: '/asset-images/air-compressor.jpg', caption: 'Trạm khí nén trung tâm' },
  { doc: 'KK-6711-01', deptCode: 'SX02', deptName: 'Dây chuyền đóng gói', code: 'TS-PKG-003', name: 'Máy đóng gói tự động Ishida', unit: 'Hệ thống', qty: 1, status: '01 - Đang sử dụng', image: '/asset-images/packaging-machine.jpg', caption: 'Chuyền đóng gói tự động số 1' },
  { doc: 'KK-6711-01', deptCode: 'SX02', deptName: 'Dây chuyền đóng gói', code: 'TS-CNV-004', name: 'Hệ thống băng tải con lăn 12m', unit: 'Bộ', qty: 2, status: '01 - Đang sử dụng', image: '/asset-images/conveyor.jpg', caption: 'Băng tải chuyền xuất hàng' },
  { doc: 'KK-6711-02', deptCode: 'KV01', deptName: 'Kho nguyên vật liệu', code: 'TS-FKL-005', name: 'Xe nâng điện Komatsu 2.5 tấn', unit: 'Chiếc', qty: 2, status: '01 - Đang sử dụng', image: '/asset-images/forklift.jpg', caption: 'Xe nâng điện kho NVL' },
  { doc: 'KK-6711-02', deptCode: 'KV01', deptName: 'Kho nguyên vật liệu', code: 'TS-PLJ-006', name: 'Xe nâng tay thủy lực Mitsubishi', unit: 'Chiếc', qty: 4, status: '02 - Chưa sử dụng', image: '/asset-images/pallet-jack.jpg', caption: 'Xe nâng tay khu xuất nhập' },
  { doc: 'KK-6711-02', deptCode: 'KT01', deptName: 'Kỹ thuật & Cơ điện', code: 'TS-GEN-007', name: 'Máy phát điện dự phòng Cummins 500kVA', unit: 'Máy', qty: 1, status: '01 - Đang sử dụng', image: '/asset-images/generator.jpg', caption: 'Máy phát điện dự phòng nhà xưởng' },
  { doc: 'KK-6711-02', deptCode: 'KT01', deptName: 'Kỹ thuật & Cơ điện', code: 'TS-AC-008', name: 'Điều hòa công nghiệp Chiller Trane', unit: 'Bộ', qty: 2, status: '03 - Hỏng chờ sửa', image: '/asset-images/air-conditioner.jpg', caption: 'Cụm làm mát mái xưởng' },
  { doc: 'KK-6711-03', deptCode: 'IT01', deptName: 'Phòng Công nghệ thông tin', code: 'TS-SRV-009', name: 'Tủ rack máy chủ Dell PowerEdge 42U', unit: 'Tủ', qty: 1, status: '01 - Đang sử dụng', image: '/asset-images/server-rack.jpg', caption: 'Phòng máy chủ trung tâm' },
  { doc: 'KK-6711-03', deptCode: 'IT01', deptName: 'Phòng Công nghệ thông tin', code: 'TS-LPT-010', name: 'Laptop Dell Latitude 5440', unit: 'Chiếc', qty: 5, status: '01 - Đang sử dụng', image: '/asset-images/laptop.jpg', caption: 'Laptop cấp phát nhân viên văn phòng' },
  { doc: 'KK-6711-03', deptCode: 'IT01', deptName: 'Phòng Công nghệ thông tin', code: 'TS-PRN-011', name: 'Máy in tem mã vạch Zebra ZT411', unit: 'Máy', qty: 2, status: '01 - Đang sử dụng', image: '/asset-images/label-printer.jpg', caption: 'Máy in tem tài sản tại kho' },
  { doc: 'KK-6711-03', deptCode: 'HC01', deptName: 'Hành chính & Thiết kế', code: 'TS-MON-012', name: 'Màn hình đồ họa Dell UltraSharp 27"', unit: 'Chiếc', qty: 4, status: '01 - Đang sử dụng', image: '/asset-images/monitor.jpg', caption: 'Màn hình phòng kỹ thuật thiết kế' },
];

const EXTRA_ASSET: MockAsset = {
  doc: 'KK-6711-03',
  deptCode: 'IT01',
  deptName: 'Phòng Công nghệ thông tin',
  code: 'TS-EX-099',
  name: 'Laptop dự phòng ngoài danh sách',
  unit: 'Chiếc',
  qty: 0,
  status: '02 - Chưa sử dụng',
  image: '/asset-images/laptop.jpg',
  caption: 'Phát hiện thêm trong đợt kiểm kê thực tế',
};

const PLANT_6712_ASSETS: MockAsset[] = PLANT_6711_ASSETS.slice(0, 6).map((a) => ({
  ...a,
  doc: a.doc.replace('6711', '6712'),
}));

const PLANT_6721_ASSETS: MockAsset[] = [
  { doc: 'KK-6721-01', deptCode: 'LG01', deptName: 'Kho vận Miền Nam', code: 'TS-LG-001', name: 'Xe nâng điện Reach Truck Toyota 2 tấn', unit: 'Chiếc', qty: 3, status: '01 - Đang sử dụng', image: '/asset-images/forklift.jpg', caption: 'Xe nâng khu kệ cao Bình Dương' },
  { doc: 'KK-6721-01', deptCode: 'LG01', deptName: 'Kho vận Miền Nam', code: 'TS-LG-002', name: 'Xe nâng tay thấp càng dài 2.5 tấn', unit: 'Chiếc', qty: 5, status: '01 - Đang sử dụng', image: '/asset-images/pallet-jack.jpg', caption: 'Xe nâng tay bốc xếp cửa xuất' },
  { doc: 'KK-6721-01', deptCode: 'LG01', deptName: 'Kho vận Miền Nam', code: 'TS-LG-003', name: 'Hệ thống băng tải phân loại tự động', unit: 'Bộ', qty: 1, status: '01 - Đang sử dụng', image: '/asset-images/conveyor.jpg', caption: 'Băng tải phân loại tuyến HCM - Đồng Nai' },
  { doc: 'KK-6721-01', deptCode: 'LG01', deptName: 'Kho vận Miền Nam', code: 'TS-LG-004', name: 'Máy quấn màng pallet tự động', unit: 'Máy', qty: 2, status: '01 - Đang sử dụng', image: '/asset-images/packaging-machine.jpg', caption: 'Khu đóng kiện xuất hàng' },
  { doc: 'KK-6721-02', deptCode: 'KT02', deptName: 'Bảo trì thiết bị', code: 'TS-LG-005', name: 'Máy phát điện dự phòng Perkins 300kVA', unit: 'Máy', qty: 1, status: '01 - Đang sử dụng', image: '/asset-images/generator.jpg', caption: 'Trạm nguồn dự phòng kho Bình Dương' },
  { doc: 'KK-6721-02', deptCode: 'KT02', deptName: 'Bảo trì thiết bị', code: 'TS-LG-006', name: 'Máy nén khí trục vít Kobelco 37kW', unit: 'Máy', qty: 1, status: '03 - Hỏng chờ sửa', image: '/asset-images/air-compressor.jpg', caption: 'Trạm khí nén bảo trì' },
  { doc: 'KK-6721-02', deptCode: 'KT02', deptName: 'Bảo trì thiết bị', code: 'TS-LG-007', name: 'Máy in nhãn vận đơn Zebra ZT231', unit: 'Máy', qty: 4, status: '01 - Đang sử dụng', image: '/asset-images/label-printer.jpg', caption: 'Bàn điều phối xuất nhập kho' },
];

function makeRecord(
  asset: MockAsset,
  period: string,
  seq: number,
  countedQty: number,
  status: string,
  note: string,
  device: string,
): InventoryRecord {
  const mm = period.slice(0, 2);
  const yyyy = `20${period.slice(2)}`;
  const day = String(Math.min(10 + seq, 28)).padStart(2, '0');
  const hh = String(8 + (seq % 8)).padStart(2, '0');
  const mi = String((seq * 7) % 60).padStart(2, '0');
  return {
    transaction_id: `MOCK-${period}-${asset.doc.split('-')[1]}-${String(seq).padStart(6, '0')}`.replace(/[^A-Za-z0-9._:#-]/g, '') + `-${yyyy}${mm}${day}${hh}${mi}00-${String(seq).padStart(6, '0')}`.slice(-22),
    document: asset.doc,
    department_code: asset.deptCode,
    department_name: asset.deptName,
    asset_code: asset.code,
    asset_name: asset.name,
    unit: asset.unit,
    book_quantity: asset.qty,
    counted_quantity: countedQty,
    status,
    note,
    performed_date: `${day}/${mm}/${yyyy}`,
    performed_time: `${hh}:${mi}:00`,
    device,
  };
}

function makeBookValues(assets: MockAsset[], period: string) {
  return [
    BOOK_HEADER,
    ...assets.map((a) => [a.doc, period, a.deptCode, a.deptName, a.code, a.name, a.unit, a.qty, a.status]),
  ];
}

async function main() {
  const cfg = loadConfig();
  if (!cfg.supabaseUrl || !cfg.supabaseServiceRoleKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in backend/.env');
  }

  const store = new SupabaseStore(cfg.supabaseUrl, cfg.supabaseServiceRoleKey);
  const now = Date.now();

  // 1. Admin + mock employees
  await store.ensureDefaultAdmin({
    identifier: cfg.defaultAdminId,
    name: cfg.defaultAdminName,
    password: cfg.defaultAdminPassword,
  });
  const admin = await store.findUserByIdentifier(cfg.defaultAdminId);
  if (!admin) throw new Error('Could not resolve admin user');

  for (const emp of [
    { identifier: 'NV001', name: 'Nguyễn Minh Quân', company_code: '6710' },
    { identifier: 'NV002', name: 'Trần Thu Hà', company_code: '6710' },
    { identifier: 'NV003', name: 'Lê Hoàng Nam', company_code: '6720' },
  ]) {
    await store.createUser({
      ...emp,
      role: 'user',
      password_hash: hashPassword('1234'),
      must_change_password: false,
      now,
    });
  }

  // 2. Master data
  await store.saveMasterData(
    {
      plants: [
        { company_code: '6710', company_name: 'Casla Group', plant: '6711', plant_name: 'Nhà máy Hà Nam' },
        { company_code: '6710', company_name: 'Casla Group', plant: '6712', plant_name: 'Kho Trung chuyển Miền Bắc' },
        { company_code: '6720', company_name: 'Casla Logistics', plant: '6721', plant_name: 'Nhà máy Bình Dương' },
      ],
      statuses: [
        { code: '01', name: 'Đang sử dụng', default_quantity: 1 },
        { code: '02', name: 'Chưa sử dụng', default_quantity: 1 },
        { code: '03', name: 'Hỏng chờ sửa', default_quantity: 1 },
        { code: '04', name: 'Thất lạc', default_quantity: 0 },
        { code: '05', name: 'Thanh lý', default_quantity: 0 },
      ],
      departments: [
        { plant: '6711', code: 'SX01', name: 'Xưởng CNC & Gia công' },
        { plant: '6711', code: 'SX02', name: 'Dây chuyền đóng gói' },
        { plant: '6711', code: 'KV01', name: 'Kho nguyên vật liệu' },
        { plant: '6711', code: 'KT01', name: 'Kỹ thuật & Cơ điện' },
        { plant: '6711', code: 'IT01', name: 'Phòng Công nghệ thông tin' },
        { plant: '6711', code: 'HC01', name: 'Hành chính & Thiết kế' },
        { plant: '6712', code: 'SX01', name: 'Khu vực đóng gói' },
        { plant: '6712', code: 'KV01', name: 'Kho trung chuyển' },
        { plant: '6721', code: 'LG01', name: 'Kho vận Miền Nam' },
        { plant: '6721', code: 'KT02', name: 'Bảo trì thiết bị' },
      ],
    },
    admin.id,
    now,
  );

  // 3. Asset media
  const mediaItems = [...PLANT_6711_ASSETS, EXTRA_ASSET, ...PLANT_6721_ASSETS].map((a) => ({
    asset_code: a.code,
    image_url: a.image,
    caption: a.caption,
    updated_at: now,
  }));
  await store.upsertAssetMedia(mediaItems);

  // 4. Historical completed/mostly completed periods across Q1-Q4 2026
  const historicalSpecs: { plant: string; period: string; assets: MockAsset[]; taker: string; device: string; skipLast: number }[] = [
    { plant: '6711', period: '0326', assets: PLANT_6711_ASSETS, taker: 'NV001', device: 'Zebra-TC26-A', skipLast: 0 },
    { plant: '6711', period: '0626', assets: PLANT_6711_ASSETS, taker: 'NV002', device: 'Zebra-TC26-B', skipLast: 0 },
    { plant: '6711', period: '0926', assets: PLANT_6711_ASSETS, taker: 'NV001', device: 'Zebra-TC26-A', skipLast: 1 },
    { plant: '6711', period: '1126', assets: PLANT_6711_ASSETS, taker: 'NV002', device: 'Zebra-TC26-B', skipLast: 1 },
    { plant: '6712', period: '1226', assets: PLANT_6712_ASSETS, taker: 'NV002', device: 'Zebra-TC26-B', skipLast: 2 },
    { plant: '6721', period: '0926', assets: PLANT_6721_ASSETS, taker: 'NV003', device: 'Zebra-TC26-MN', skipLast: 0 },
    { plant: '6721', period: '1226', assets: PLANT_6721_ASSETS, taker: 'NV003', device: 'Zebra-TC26-MN', skipLast: 1 },
  ];

  for (const spec of historicalSpecs) {
    const validated = validateBookValues(makeBookValues(spec.assets, spec.period));
    await store.saveBook({
      plant: spec.plant,
      period: spec.period,
      etag: validated.etag,
      values: validated.values,
      row_count: validated.rowCount,
      updated_by: admin.id,
      updated_at: now - 3600_000,
    });
    const toScan = spec.assets.slice(0, spec.assets.length - spec.skipLast);
    const records = toScan.map((a, idx) =>
      makeRecord(
        a,
        spec.period,
        idx + 1,
        (a.code === 'TS-PLJ-006' && spec.period === '0926') ||
          (a.code === 'TS-LG-002' && spec.period === '1226')
          ? a.qty - 1
          : a.qty,
        a.status,
        a.code === 'TS-PLJ-006' && spec.period === '0926'
          ? 'Thiếu 1 xe đang bảo dưỡng'
          : a.code === 'TS-LG-002' && spec.period === '1226'
            ? 'Thiếu 1 xe nâng đang cho kho vệ tinh mượn'
            : 'Đã kiểm kê đủ',
        spec.device,
      ),
    );
    await store.insertInventoryRows({
      plant: spec.plant,
      period: spec.period,
      taker: spec.taker,
      receivedAt: now - 1000 * 60 * 60,
      records,
    });
  }

  // 5. Active current period 1226 for plant 6711 with rich states:
  //    matched, uncounted (2), diff (1), damaged status (1), extra out-of-doc (1), deleted scan (1)
  const validated1226 = validateBookValues(makeBookValues(PLANT_6711_ASSETS, '1226'));
  await store.saveBook({
    plant: '6711',
    period: '1226',
    etag: validated1226.etag,
    values: validated1226.values,
    row_count: validated1226.rowCount,
    updated_by: admin.id,
    updated_at: now,
  });

  const recs1226: InventoryRecord[] = [
    makeRecord(PLANT_6711_ASSETS[0]!, '1226', 1, 2, '01 - Đang sử dụng', 'Hoạt động bình thường', 'Zebra-TC26-A'),
    makeRecord(PLANT_6711_ASSETS[1]!, '1226', 2, 1, '01 - Đang sử dụng', 'Đã dán lại tem mới', 'Zebra-TC26-A'),
    makeRecord(PLANT_6711_ASSETS[2]!, '1226', 3, 1, '01 - Đang sử dụng', 'OK', 'Zebra-TC26-A'),
    makeRecord(PLANT_6711_ASSETS[3]!, '1226', 4, 2, '01 - Đang sử dụng', 'OK', 'Zebra-TC26-B'),
    makeRecord(PLANT_6711_ASSETS[4]!, '1226', 5, 2, '01 - Đang sử dụng', 'Đủ 2 xe nâng tại kho', 'Zebra-TC26-B'),
    // Diff: book=4, counted=3
    makeRecord(PLANT_6711_ASSETS[5]!, '1226', 6, 3, '02 - Chưa sử dụng', 'Thiếu 1 chiếc đang cho xưởng B mượn', 'Zebra-TC26-B'),
    makeRecord(PLANT_6711_ASSETS[6]!, '1226', 7, 1, '01 - Đang sử dụng', 'Đủ điều kiện vận hành', 'Zebra-TC26-A'),
    // Damaged status
    makeRecord(PLANT_6711_ASSETS[7]!, '1226', 8, 2, '03 - Hỏng chờ sửa', '1 máy lỗi block lạnh chờ kỹ thuật', 'Zebra-TC26-A'),
    makeRecord(PLANT_6711_ASSETS[8]!, '1226', 9, 1, '01 - Đang sử dụng', 'OK', 'Zebra-TC26-C'),
    // Extra out-of-document asset
    makeRecord(EXTRA_ASSET, '1226', 10, 1, '02 - Chưa sử dụng', 'Phát hiện thêm tại phòng IT', 'Zebra-TC26-C'),
    // Mistaken scan that will be marked deleted
    makeRecord(PLANT_6711_ASSETS[0]!, '1226', 11, 1, '01 - Đang sử dụng', 'Quét trùng nhầm', 'Zebra-TC26-A'),
  ];
  await store.insertInventoryRows({
    plant: '6711',
    period: '1226',
    taker: 'NV001',
    receivedAt: now,
    records: recs1226,
  });

  // Mark mistaken scan #11 as deleted
  await store.markRowDeleted({
    plant: '6711',
    period: '1226',
    transaction_id: recs1226[10]!.transaction_id,
    user: 'NV001',
    device: 'Zebra-TC26-A',
    receivedAt: now + 60_000,
  });

  const summaries = await store.listReportSummaries();
  console.log('Seed completed! Periods in Supabase:', JSON.stringify(summaries, null, 2));
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
