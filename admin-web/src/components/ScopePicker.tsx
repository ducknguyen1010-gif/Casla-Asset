import { useEffect, useState } from 'react';
import { ALL_COMPANIES, listAllUsers, type MasterPlant, type User } from '../lib/api';
import { plain } from '../lib/assign';
import { describeError } from '../lib/messages';
import { ErrorNote } from './ui';

const plantId = (p: MasterPlant) => p.company_code + ':' + p.plant;

/** Plants grouped by company. Ticking a company ticks all of its plants. */
export function PlantPicker({ plants, value, onChange }: {
  plants: MasterPlant[]; value: string[]; onChange: (value: string[]) => void;
}) {
  const companies = [...new Map(plants.map(p => [p.company_code, p.company_name]))];
  const set = (ids: string[], on: boolean) => onChange([...value.filter(id => !ids.includes(id)), ...(on ? ids : [])]);
  return <div className="plant-list">
    {companies.map(([code, name]) => {
      const own = plants.filter(p => p.company_code === code);
      const ids = own.map(plantId);
      const chosen = ids.filter(id => value.includes(id)).length;
      return <fieldset key={code} className="scope-group">
        <legend><label><input type="checkbox" checked={chosen === ids.length}
          ref={box => { if (box) box.indeterminate = chosen > 0 && chosen < ids.length; }}
          onChange={e => set(ids, e.target.checked)} /> Công ty {code} · {name}</label></legend>
        {own.map(p => <label key={p.plant}><input type="checkbox" checked={value.includes(plantId(p))}
          onChange={e => set([plantId(p)], e.target.checked)} /> {p.plant} · {p.plant_name}</label>)}
      </fieldset>;
    })}
  </div>;
}

const SHOWN = 30;

/** The people whose assets a team manager sees. */
export function PeoplePicker({ company, self, value, onChange }: {
  company: string; self?: string; value: string[]; onChange: (value: string[]) => void;
}) {
  const [users, setUsers] = useState<User[]>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void listAllUsers().then(setUsers).catch(e => setError(describeError(e))); }, []);

  const pool = users?.filter(u => u.role === 'user' && u.id !== self &&
    (company === ALL_COMPANIES || u.company_code === ALL_COMPANIES || u.company_code === company)) ?? [];
  const missing = users ? value.filter(id => !pool.some(u => u.id === id)) : [];
  const matches = pool.filter(u => !value.includes(u.id) && plain(u.identifier + ' ' + u.name).includes(plain(query.trim())));
  const option = (u: User) => <label key={u.id}><input type="checkbox" checked={value.includes(u.id)}
    onChange={e => onChange(e.target.checked ? [...value, u.id] : value.filter(id => id !== u.id))} /> {u.identifier} · {u.name}</label>;
  return <fieldset className="scope-group">
    <legend>Nhân viên phụ trách ({value.length})</legend>
    <ErrorNote message={error} />
    {missing.length > 0 && <button type="button" className="button" onClick={() => onChange(value.filter(id => !missing.includes(id)))}>
      Bỏ {missing.length} người đã xóa hoặc ngoài công ty
    </button>}
    {pool.filter(u => value.includes(u.id)).map(option)}
    <input className="input" type="search" aria-label="Tìm nhân viên" placeholder="Tìm theo mã hoặc họ tên"
      value={query} onChange={e => setQuery(e.target.value)} />
    <div className="people-list">{matches.slice(0, SHOWN).map(option)}</div>
    {!users && !error ? <span role="status">Đang tải danh sách…</span>
      : matches.length > SHOWN ? <span className="muted">Còn {matches.length - SHOWN} người. Nhập mã hoặc tên để thu hẹp.</span>
      : !matches.length && users && <span className="muted">Không còn nhân viên phù hợp.</span>}
  </fieldset>;
}
