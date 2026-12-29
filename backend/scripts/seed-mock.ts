import 'dotenv/config';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { bookKey, commitBookChange, getNamed, HOLDER_TITLE, isArchived, setNamed, USER_TITLE, validateBookValues, type SheetCell } from '../src/inventory/books';
import { cellText } from '../src/inventory/files';
import type { MasterData } from '../src/inventory/master';
import type { InventoryRecord } from '../src/inventory/records';
import { accessPolicy } from '../src/lib/access';
import { loadConfig } from '../src/lib/config';
import { hashPassword, sha256Hex } from '../src/lib/password';
import { SupabaseStore, type Store } from '../src/lib/store';

// Adds mock data next to what is already stored. Running it again adds nothing twice.

const HEADER = ['Chứng từ kiểm kê', 'Kỳ', 'Mã BP sử dụng', 'BP sử dụng', 'Mã Tài Sản', 'Tên tài sản', 'ĐVT', 'SL sổ sách', 'Trạng thái'];
const DATE_TITLE = 'Ngày đưa vào sử dụng';
const PERIODS = ['0626', '0926', '1126', '1226'];
const ASSETS_PER_PLANT = 150;
const STAFF_PER_PLANT = 12;

const PLANTS: MasterData['plants'] = [
  ['6710', 'Casla Group', '6711', 'Nhà máy Hà Nam'],
  ['6710', 'Casla Group', '6712', 'Kho Trung chuyển Miền Bắc'],
  ['6710', 'Casla Group', '6713', 'Nhà máy Bắc Ninh'],
  ['6720', 'Casla Logistics', '6721', 'Nhà máy Bình Dương'],
  ['6720', 'Casla Logistics', '6722', 'Kho Đồng Nai'],
  ['6730', 'Casla Stone', '6731', 'Nhà máy đá Hòa Lạc'],
  ['6730', 'Casla Stone', '6732', 'Nhà máy đá Đà Nẵng'],
  ['6740', 'Casla Service', '6741', 'Văn phòng Hà Nội'],
].map(([company_code, company_name, plant, plant_name]) => ({ company_code: company_code!, company_name: company_name!, plant: plant!, plant_name: plant_name! }));

const STATUSES: MasterData['statuses'] = [
  { code: '01', name: 'Đang sử dụng', default_quantity: 1 },
  { code: '02', name: 'Chưa sử dụng', default_quantity: 1 },
  { code: '03', name: 'Hỏng chờ sửa', default_quantity: 1 },
  { code: '04', name: 'Thất lạc', default_quantity: 0 },
  { code: '05', name: 'Thanh lý', default_quantity: 0 },
  // 07 is left out: the scanner proposes it for assets outside the document.
  { code: '06', name: 'Đang sửa chữa', default_quantity: 1 },
  { code: '08', name: 'Hủy phế', default_quantity: 0 },
];

const DEPARTMENTS: Record<string, string> = {
  IT01: 'Phòng Công nghệ thông tin', HC01: 'Hành chính nhân sự', KT01: 'Kỹ thuật & Cơ điện',
  KV01: 'Kho vận', SX01: 'Xưởng gia công', SX02: 'Dây chuyền đóng gói',
};

/** Image name, code prefix, departments, unit, largest quantity, models. */
const CATALOG: [string, string, string[], string, number, string[]][] = [
  ['laptop', 'LPT', ['IT01', 'HC01', 'KT01'], 'Chiếc', 1, ['Laptop Dell Latitude 5440', 'Laptop Lenovo ThinkPad T14', 'Laptop HP EliteBook 840', 'MacBook Air M3 13 inch']],
  ['desktop-pc', 'PC', ['IT01', 'HC01', 'KV01'], 'Bộ', 1, ['Máy tính để bàn Dell OptiPlex 7010', 'Máy tính HP ProDesk 400', 'Máy trạm Lenovo ThinkStation P3']],
  ['monitor', 'MON', ['IT01', 'HC01', 'KT01'], 'Chiếc', 2, ['Màn hình Dell P2422H 24 inch', 'Màn hình LG 27UP850 27 inch', 'Màn hình Samsung S33A 24 inch']],
  ['printer', 'PRN', ['HC01', 'KV01'], 'Máy', 1, ['Máy in laser HP LaserJet Pro M404', 'Máy in Canon LBP 226dw', 'Máy in Brother HL-L2366DW']],
  ['photocopier', 'PHO', ['HC01'], 'Máy', 1, ['Máy photocopy Ricoh IM 3000', 'Máy photocopy Canon iR 2625']],
  ['label-printer', 'LBL', ['KV01', 'SX02'], 'Máy', 1, ['Máy in tem Zebra ZT411', 'Máy in nhãn TSC TE210', 'Máy in tem Godex G500']],
  ['network-switch', 'SW', ['IT01'], 'Thiết bị', 1, ['Switch Cisco Catalyst 9200L 24 cổng', 'Switch Aruba 2930F 48 cổng', 'Switch MikroTik CRS326']],
  ['server-rack', 'SRV', ['IT01'], 'Tủ', 1, ['Máy chủ Dell PowerEdge R750', 'Máy chủ HPE ProLiant DL380', 'Tủ rack 42U kèm PDU']],
  ['ups', 'UPS', ['IT01', 'KT01'], 'Bộ', 1, ['Bộ lưu điện APC Smart-UPS 3000VA', 'Bộ lưu điện Santak C3K', 'Bộ lưu điện Eaton 9PX']],
  ['projector', 'PRJ', ['HC01'], 'Chiếc', 1, ['Máy chiếu Epson EB-X51', 'Máy chiếu ViewSonic PA503X']],
  ['cctv', 'CAM', ['IT01', 'HC01'], 'Chiếc', 4, ['Camera Hikvision DS-2CD2143', 'Camera Dahua IPC-HFW2431', 'Camera Axis P3245']],
  ['tablet', 'TAB', ['KV01', 'IT01'], 'Chiếc', 1, ['iPad 10.9 inch', 'Samsung Galaxy Tab Active4 Pro']],
  ['barcode-scanner', 'PDA', ['KV01', 'SX02'], 'Chiếc', 1, ['Máy quét Zebra DS2208', 'PDA Zebra TC26', 'Máy quét Honeywell Voyager 1450g']],
  ['office-desk', 'DSK', ['HC01', 'IT01'], 'Chiếc', 12, ['Bàn làm việc Hòa Phát 1m4', 'Bàn họp 12 chỗ', 'Cụm bàn làm việc 4 chỗ']],
  ['office-chair', 'CHR', ['HC01', 'IT01'], 'Chiếc', 20, ['Ghế xoay lưới Hòa Phát GL309', 'Ghế công thái học Sihoo M57']],
  ['filing-cabinet', 'CAB', ['HC01', 'KT01'], 'Chiếc', 6, ['Tủ hồ sơ sắt 4 ngăn', 'Tủ tài liệu Hòa Phát TU09K3']],
  ['air-conditioner', 'AC', ['HC01', 'KT01'], 'Bộ', 2, ['Điều hòa Daikin Inverter 18.000 BTU', 'Điều hòa Panasonic 12.000 BTU', 'Điều hòa âm trần LG 36.000 BTU']],
  ['refrigerator', 'REF', ['HC01'], 'Chiếc', 1, ['Tủ lạnh Panasonic 322 lít', 'Tủ lạnh Samsung Inverter 382 lít']],
  ['fire-extinguisher', 'PCC', ['HC01', 'KV01', 'SX01'], 'Bình', 10, ['Bình chữa cháy bột ABC 8kg', 'Bình chữa cháy CO2 MT5']],
  ['forklift', 'FKL', ['KV01'], 'Chiếc', 1, ['Xe nâng điện Komatsu 2.5 tấn', 'Xe nâng dầu Toyota 8FD30', 'Xe nâng Reach Truck Linde R16']],
  ['pallet-jack', 'PLJ', ['KV01', 'SX02'], 'Chiếc', 4, ['Xe nâng tay Mitsubishi 2.5 tấn', 'Xe nâng tay điện Heli 1.5 tấn']],
  ['truck', 'TRK', ['KV01'], 'Xe', 1, ['Xe tải Hino 5 tấn thùng kín', 'Xe tải Isuzu NQR 5.5 tấn']],
  ['pickup', 'PKU', ['HC01', 'KV01'], 'Xe', 1, ['Xe bán tải Ford Ranger XLS', 'Xe bán tải Toyota Hilux']],
  ['scissor-lift', 'LFT', ['KT01'], 'Chiếc', 1, ['Thang nâng cắt kéo Genie GS-1932', 'Thang nâng JLG 1930ES']],
  ['pallet-rack', 'RCK', ['KV01'], 'Bộ', 8, ['Kệ pallet Selective 4 tầng', 'Kệ trung tải 5 tầng']],
  ['cnc-machine', 'CNC', ['SX01'], 'Máy', 1, ['Trung tâm gia công CNC Makino a51', 'Máy phay CNC Haas VF-2', 'Máy CNC 5 trục DMG Mori']],
  ['lathe', 'LTH', ['SX01'], 'Máy', 1, ['Máy tiện vạn năng Takisawa', 'Máy tiện CNC Okuma LB3000']],
  ['milling-machine', 'MIL', ['SX01'], 'Máy', 1, ['Máy phay đứng Makino KE55', 'Máy phay vạn năng 6M82']],
  ['drill-press', 'DRL', ['SX01', 'KT01'], 'Máy', 1, ['Máy khoan bàn Hồng Ký 13mm', 'Máy khoan cần Z3050']],
  ['welding-machine', 'WLD', ['SX01', 'KT01'], 'Máy', 2, ['Máy hàn MIG Jasic 250A', 'Máy hàn TIG Panasonic YC-300']],
  ['industrial-robot', 'ROB', ['SX01', 'SX02'], 'Bộ', 1, ['Robot hàn ABB IRB 1520', 'Robot gắp KUKA KR 10', 'Robot xếp pallet Fanuc M-410']],
  ['air-compressor', 'CMP', ['KT01'], 'Máy', 1, ['Máy nén khí trục vít Atlas Copco GA37', 'Máy nén khí Hitachi 22kW']],
  ['generator', 'GEN', ['KT01'], 'Máy', 1, ['Máy phát điện Cummins 500kVA', 'Máy phát điện Perkins 300kVA']],
  ['water-pump', 'PMP', ['KT01'], 'Máy', 2, ['Bơm ly tâm Ebara 7.5kW', 'Bơm trục đứng Grundfos CR 32']],
  ['electric-motor', 'MOT', ['KT01', 'SX01'], 'Chiếc', 3, ['Động cơ điện ABB 15kW', 'Động cơ giảm tốc Siemens 5.5kW']],
  ['overhead-crane', 'CRN', ['SX01', 'KV01'], 'Bộ', 1, ['Cầu trục dầm đơn 5 tấn', 'Cầu trục dầm đôi 10 tấn']],
  ['conveyor', 'CNV', ['SX02'], 'Bộ', 2, ['Băng tải con lăn 12m', 'Băng tải PVC 8m']],
  ['packaging-machine', 'PKG', ['SX02'], 'Máy', 1, ['Máy đóng gói tự động Ishida', 'Máy quấn màng pallet', 'Máy dán thùng carton']],
  ['stone-saw', 'SAW', ['SX01'], 'Máy', 1, ['Máy cắt đá cầu Breton', 'Máy cắt tia nước Flow Mach 3']],
  ['scale', 'SCL', ['KV01', 'SX02'], 'Chiếc', 1, ['Cân sàn điện tử 3 tấn', 'Cân bàn CAS 300kg']],
  ['electrical-cabinet', 'ELC', ['KT01'], 'Tủ', 1, ['Tủ điện phân phối MSB 1000A', 'Tủ điều khiển PLC Siemens']],
];

const FAMILY = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Ngô'];
const MIDDLE = ['Văn', 'Thị', 'Minh', 'Thu', 'Đức', 'Ngọc', 'Quang', 'Thanh'];
const GIVEN = ['An', 'Bình', 'Chi', 'Dũng', 'Giang', 'Hải', 'Hương', 'Khánh', 'Linh', 'Long', 'Mai', 'Nam', 'Phương', 'Quân', 'Sơn', 'Trang', 'Tuấn', 'Yến'];

/** A stable number in [0, 1) so that every run builds the same data. */
const chance = (key: string) => parseInt(sha256Hex(key).slice(0, 8), 16) / 2 ** 32;
const pick = <T>(list: T[], key: string): T => list[Math.floor(chance(key) * list.length)]!;
const pad = (value: number, size: number) => String(value).padStart(size, '0');

async function inChunks<T>(items: T[], size: number, job: (item: T) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(job));
}

function plantAssets(plant: string) {
  return Array.from({ length: ASSETS_PER_PLANT }, (_, i) => {
    const [image, prefix, departments, unit, most, models] = CATALOG[i % CATALOG.length]!;
    const code = `${plant}-${prefix}-${pad(Math.floor(i / CATALOG.length) + 1, 3)}`;
    const department = pick(departments, code + 'dept');
    return {
      image, code, department, unit, name: pick(models, code),
      document: `KK-${plant}-${pad(Object.keys(DEPARTMENTS).indexOf(department) + 1, 2)}`,
      quantity: 1 + Math.floor(chance(code + 'qty') * most),
      since: `${pad(1 + Math.floor(chance(code + 'd') * 28), 2)}/${pad(1 + Math.floor(chance(code + 'm') * 12), 2)}/${2018 + Math.floor(chance(code + 'y') * 8)}`,
    };
  });
}

function statusOf(code: string, period: string) {
  const n = chance(code + period + 'status');
  return n < 0.82 ? '01' : n < 0.9 ? '02' : n < 0.93 ? '03' : n < 0.97 ? '06' : n < 0.99 ? '08' : '05';
}

export async function seed(store: Store, actor: string, images: string[], now = Date.now()) {
  // Master data: add what is missing. A plant this script does not know means real data.
  const current = await store.getMasterData();
  const foreign = current?.plants.filter(p => !PLANTS.some(m => m.plant === p.plant)) ?? [];
  if (foreign.length) throw new Error(`Dừng: danh mục có nhà máy ngoài bộ mock (${foreign.map(p => p.plant).join(', ')}).`);
  const merge = <T>(old: T[] | undefined, extra: T[], key: (item: T) => string) =>
    [...(old ?? []), ...extra.filter(item => !old?.some(o => key(o) === key(item)))];
  const master: MasterData = {
    plants: merge(current?.plants, PLANTS, p => p.plant),
    statuses: merge(current?.statuses, STATUSES, s => s.code),
    departments: merge(current?.departments, PLANTS.flatMap(({ plant }) =>
      Object.entries(DEPARTMENTS).map(([code, name]) => ({ plant, code, name }))), d => d.plant + d.code),
  };
  if (!await store.saveMasterData(master, actor, Math.max(now, (current?.updated_at ?? 0) + 1), current?.updated_at ?? null)) {
    throw new Error('Danh mục vừa thay đổi. Hãy chạy lại.');
  }
  const label = (code: string) => `${code} - ${master.statuses.find(s => s.code === code)!.name}`;
  const departmentName = (plant: string, code: string) => master.departments.find(d => d.plant === plant && d.code === code)!.name;

  // Accounts: existing ones keep their password, name and rights.
  const password_hash = hashPassword('1234');
  const people = PLANTS.flatMap(({ plant, company_code }) => [
    { identifier: `HCNS${plant}`, group: 'manager' as const },
    { identifier: `QLN${plant}`, group: 'lead' as const },
    { identifier: `IT${plant}`, group: 'it' as const },
    ...Array.from({ length: STAFF_PER_PLANT }, (_, i) => ({ identifier: `NV${plant}${pad(i + 1, 2)}`, group: 'staff' as const })),
  ].map(person => ({ ...person, plant, company_code,
    name: `${pick(FAMILY, person.identifier + 'f')} ${pick(MIDDLE, person.identifier + 'm')} ${pick(GIVEN, person.identifier + 'g')}` })));
  const { revision, ...policy } = await accessPolicy(store);
  let added = 0;
  // Company managers cover several companies, so their own company code stays open and the plants set the limit.
  for (const [identifier, name, companies] of [
    ['QLCT01', 'Hoàng Đức Long', ['6710', '6720']], ['QLCT02', 'Lê Thu Phương', ['6730', '6740']],
  ] as const) {
    const user = await store.createUser({ identifier, name, company_code: '*', role: 'user', password_hash, must_change_password: false, now });
    if (user === 'exists') continue;
    policy.users[user.id] = { group: 'director', overrides: {},
      plants: PLANTS.filter(p => companies.some(code => code === p.company_code)).map(p => `${p.company_code}:${p.plant}`) };
    added++;
  }
  await inChunks(people, 10, async ({ identifier, name, company_code, group, plant }) => {
    const user = await store.createUser({ identifier, name, company_code, role: 'user', password_hash, must_change_password: false, now });
    if (user === 'exists') return;
    policy.users[user.id] = { group, overrides: {}, plants: [`${company_code}:${plant}`] };
    added++;
  });
  // A new team manager looks after the first four people of the plant.
  for (const { plant } of PLANTS) {
    const lead = await store.findUserByIdentifier(`QLN${plant}`);
    const access = lead && policy.users[lead.id];
    if (!access || access.group !== 'lead' || access.people) continue;
    const team = await Promise.all([1, 2, 3, 4].map(i => store.findUserByIdentifier(`NV${plant}${pad(i, 2)}`)));
    access.people = team.flatMap(user => user ? [user.id] : []);
    added++;
  }
  policy.since ||= now;
  if (added && !await store.savePolicy(revision, policy, actor, { identifier: `${added} tài khoản mock`, change: { groups: policy.groups } })) {
    throw new Error('Phân quyền vừa thay đổi. Tài khoản mock mới đang ở nhóm mặc định, hãy gán lại trên Admin.');
  }

  await inChunks(PLANTS, 4, async ({ plant, company_code }) => {
    const staff = people.filter(p => p.plant === plant && p.group === 'staff');
    for (const identifier of ['NV001', 'NV002', 'NV003']) {
      const user = await store.findUserByIdentifier(identifier);
      if (user && !user.disabled_at && user.company_code === company_code) staff.push({ ...staff[0]!, identifier, name: user.name });
    }
    const holder = (code: string) => { const { identifier, name } = pick(staff, code + 'holder'); return `${identifier} - ${name}`; };
    // Most people use what they manage; the rest is lent to a colleague.
    const user = (code: string, manager: string) => chance(code + 'lent') < 0.7 ? manager : holder(code + 'user');
    const assets = plantAssets(plant);

    await store.upsertAssetMedia(assets.flatMap(asset => {
      const files = images.filter(file => file.replace(/(-\d+)?\.jpg$/, '') === asset.image);
      return files.length ? [{ asset_code: asset.code, image_url: '/asset-images/' + pick(files, asset.code + 'image'), caption: asset.name, updated_at: now }] : [];
    }));

    for (const period of PERIODS) {
      const book = await store.getBook(plant, period);
      if (book && isArchived(book.values[0]!)) continue;
      const values: SheetCell[][] = [...(book?.values ?? [HEADER])];
      const known = new Set(values.slice(1).map(bookKey));
      let changed = !book;
      // Older mock rows have no holder yet; rows this script made may be unassigned on purpose.
      values.forEach((row, i) => {
        if (!i || isArchived(row) || cellText(row[4]).startsWith(plant + '-') || getNamed(values, row, HOLDER_TITLE)) return;
        setNamed(values, i, HOLDER_TITLE, holder(cellText(row[4])));
        changed = true;
      });
      const usersKnown = values[0]!.some(cell => cell === USER_TITLE);
      for (const asset of assets) {
        const row = [asset.document, period, asset.department, departmentName(plant, asset.department), asset.code, asset.name,
          asset.unit, asset.quantity, label(statusOf(asset.code, period))];
        if (known.has(bookKey(row))) continue;
        values.push(row);
        setNamed(values, values.length - 1, DATE_TITLE, asset.since);
        if (chance(asset.code + 'assigned') < 0.92) setNamed(values, values.length - 1, HOLDER_TITLE, holder(asset.code));
        changed = true;
      }
      // Books from before the user column get it once; later edits are kept.
      if (!usersKnown) values.forEach((row, i) => {
        const manager = getNamed(values, row, HOLDER_TITLE);
        if (!i || isArchived(row) || !manager) return;
        setNamed(values, i, USER_TITLE, user(cellText(row[4]), manager));
        changed = true;
      });
      const version = Math.max(now, (book?.updated_at ?? 0) + 1);
      if (book && changed) {
        await commitBookChange(store, book, values, actor, version, { action: 'book.uploaded', targetType: 'book', targetId: `${plant}-${period}` });
      } else if (changed) {
        const { etag, rowCount } = validateBookValues(values);
        await store.insertBook({ plant, period, etag, values, row_count: rowCount, updated_by: actor, updated_at: version });
      }

      const month = `20${period.slice(2)}${period.slice(0, 2)}`;
      const progress = period === PERIODS.at(-1) ? 0.7 : 0.97;
      const records = assets.flatMap((asset, i): InventoryRecord[] => {
        const key = asset.code + period;
        if (chance(key + 'count') >= progress) return [];
        const off = chance(key + 'off') < 0.05 ? (chance(key + 'sign') < 0.7 ? -1 : 1) : 0;
        const [day, hour, minute] = [pad(5 + (i % 20), 2), pad(8 + (i % 9), 2), pad((i * 7) % 60, 2)];
        return [{
          transaction_id: `MOCK-${plant}-${month}${day}${hour}${minute}00-${pad(i + 1, 6)}`,
          document: asset.document, department_code: asset.department, department_name: departmentName(plant, asset.department),
          asset_code: asset.code, asset_name: asset.name, unit: asset.unit, book_quantity: asset.quantity,
          counted_quantity: asset.quantity + off, status: label(statusOf(asset.code, period)),
          note: off < 0 ? 'Thiếu 1, đang cho bộ phận khác mượn' : off > 0 ? 'Thừa 1 so với sổ' : '',
          performed_date: `${day}/${period.slice(0, 2)}/20${period.slice(2)}`, performed_time: `${hour}:${minute}:00`, device: `Zebra-TC26-${plant}`,
        }];
      });
      // Two assets outside the document in every period.
      records.push(...records.slice(0, 2).map((record, i) => ({ ...record, asset_code: `${plant}-NEW-${pad(i + 1, 3)}`, book_quantity: 0, counted_quantity: 1,
        transaction_id: record.transaction_id.replace(/\d{6}$/, pad(900001 + i, 6)), note: 'Phát hiện thêm khi kiểm kê' })));
      const receivedAt = Date.UTC(2000 + Number(period.slice(2)), Number(period.slice(0, 2)) - 1, 25, 3);
      for (let i = 0; i < records.length; i += 50) {
        await store.insertInventoryRows({ plant, period, taker: staff[(i / 50) % staff.length]!.identifier, receivedAt, records: records.slice(i, i + 50) });
      }
      const mistaken = { ...records[0]!, transaction_id: records[0]!.transaction_id.replace(/\d{6}$/, '900009'), note: 'Quét trùng' };
      await store.insertInventoryRows({ plant, period, taker: staff[0]!.identifier, receivedAt, records: [mistaken] });
      await store.markRowDeleted({ plant, period, transaction_id: mistaken.transaction_id, user: staff[0]!.identifier, device: mistaken.device, receivedAt });
    }
  });
  return { users: added, assets: PLANTS.length * ASSETS_PER_PLANT, books: PLANTS.length * PERIODS.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cfg = loadConfig();
  if (!cfg.supabaseUrl || !cfg.supabaseServiceRoleKey) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in backend/.env');
  const store = new SupabaseStore(cfg.supabaseUrl, cfg.supabaseServiceRoleKey);
  await store.ensureDefaultAdmin({ identifier: cfg.defaultAdminId, name: cfg.defaultAdminName, password: cfg.defaultAdminPassword });
  const admin = await store.findUserByIdentifier(cfg.defaultAdminId);
  if (!admin) throw new Error('Could not resolve admin user');
  console.log('Đã nạp dữ liệu mock:', await seed(store, admin.id, await fs.readdir(new URL('../public/asset-images', import.meta.url))));
}
