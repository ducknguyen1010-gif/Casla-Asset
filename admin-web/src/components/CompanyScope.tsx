import { useEffect, useState } from 'react';
import { ALL_COMPANIES, getMasterData, type MasterPlant } from '../lib/api';
import { Field } from './ui';

export function CompanyScope({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const [plants, setPlants] = useState<MasterPlant[]>();
  useEffect(() => {
    void getMasterData().then(master => setPlants(master.plants ?? [])).catch(() => setPlants([]));
  }, []);

  const companies = new Map(plants?.map(p => [p.company_code, p.company_name]));
  const allowed = plants?.filter(p => value === ALL_COMPANIES || p.company_code === value);
  const hint = !plants ? 'Đang tải danh mục…' : !plants.length
    ? 'Chưa tải được danh mục. Nhập mã công ty hoặc * cho tất cả công ty.'
    : !value ? 'Chọn công ty được phép kiểm kê và quản lý tài sản.'
    : !allowed?.length ? 'Mã hiện tại không có trong danh mục nhà máy.'
    : `${allowed.length} nhà máy · ${allowed.map(p => p.plant).join(', ')}`;

  return (
    <Field label="Phạm vi công ty trên Portal và app kiểm kê" hint={hint}>
      {plants && !plants.length ? (
        <input className="input" value={value} onChange={e => onChange(e.target.value)}
          pattern="\*|[0-9A-Za-z]{1,10}" autoComplete="off" required />
      ) : (
        <select className="input" value={value} onChange={e => onChange(e.target.value)} required>
          <option value="" disabled>Chọn phạm vi</option>
          {value && value !== ALL_COMPANIES && !companies.has(value) && <option value={value}>{value}</option>}
          {[...companies].map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}
          <option value={ALL_COMPANIES}>Tất cả công ty</option>
        </select>
      )}
    </Field>
  );
}
