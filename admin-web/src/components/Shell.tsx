import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { User } from '../lib/api';
import { NAV, findPage } from '../lib/nav';

const Icon = ({ path }: { path: string }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
);

/** Sidebar with one sub-menu per area, and the heading of the open page. */
export function Shell({ user, current, onChangePassword, onLogout, children }: {
  user: User; current: ReturnType<typeof findPage>; onChangePassword: () => void; onLogout: () => void; children: ReactNode;
}) {
  const [open, setOpen] = useState<string>(current.group);
  const [menu, setMenu] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(current.page.id);
  useEffect(() => {
    if (shown.current === current.page.id) return;
    shown.current = current.page.id;
    setOpen(current.group);
    setMenu(false);
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, [current]);

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div>
            <img src="./casla-logo-white-compact.svg" alt="CASLA" width={118} height={38} />
            <strong>Quản trị tài sản</strong>
          </div>
          <button type="button" className="menu-toggle" aria-expanded={menu} aria-controls="admin-menu" onClick={() => setMenu(!menu)}>
            {menu ? 'Đóng menu' : 'Menu'}
          </button>
        </div>
        <div id="admin-menu" className={menu ? 'sidebar-menu sidebar-menu-open' : 'sidebar-menu'}>
          <nav aria-label="Mục quản trị">
            {NAV.map((group, index) => {
              const expanded = open === group.label;
              return <div key={group.label}>
                <button type="button" className="nav-parent" aria-expanded={expanded} aria-controls={`nav-${index}`}
                  data-current={group.label === current.group || undefined}
                  onClick={() => setOpen(expanded ? '' : group.label)}>
                  <Icon path={group.icon} /><span>{group.label}</span><Icon path="m9 6 6 6-6 6" />
                </button>
                <ul id={`nav-${index}`} className="nav-children" hidden={!expanded}>
                  {group.items.map(page => <li key={page.id}>
                    <a href={'#/' + page.id} aria-current={page.id === current.page.id ? 'page' : undefined}>{page.label}</a>
                  </li>)}
                </ul>
              </div>;
            })}
          </nav>
          <div className="sidebar-account">
            <strong>{user.name}</strong>
            <span>{user.identifier}</span>
            <button type="button" onClick={onChangePassword}>Đổi mật khẩu</button>
            <button type="button" onClick={onLogout}>Đăng xuất</button>
          </div>
        </div>
      </aside>
      <main className="content">
        <header className="page-header">
          <p className="muted">{current.group} / {current.page.label}</p>
          <h1 ref={heading} tabIndex={-1}>{current.page.label}</h1>
          <p className="muted">{current.page.about}</p>
        </header>
        {children}
      </main>
    </div>
  );
}
