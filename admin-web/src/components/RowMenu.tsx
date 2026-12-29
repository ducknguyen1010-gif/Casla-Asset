import { type ReactNode, useEffect, useId, useRef } from 'react';

/** Less used row actions. A popover, so the scrolling table does not cut it off. */
export function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = () => menu.current?.matches(':popover-open') && menu.current.hidePopover();
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, []);
  return <>
    <button ref={button} type="button" className="button button-small" popoverTarget={id} aria-label={label}>Khác ▾</button>
    <div ref={menu} id={id} popover="auto" className="row-menu" onClick={() => menu.current?.hidePopover()}
      onToggle={event => {
        if (event.newState !== 'open') return;
        const at = button.current!.getBoundingClientRect();
        const box = event.currentTarget;
        const below = at.bottom + 4;
        box.style.left = `${Math.max(8, at.right - box.offsetWidth)}px`;
        box.style.top = `${below + box.offsetHeight > innerHeight ? Math.max(8, at.top - 4 - box.offsetHeight) : below}px`;
      }}>{children}</div>
  </>;
}
