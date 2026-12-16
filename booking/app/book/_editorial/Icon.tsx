const shapes = {
  arrow: <><path d="M3 12h18M14 5l7 7-7 7"/></>,
  up: <><path d="M5 19 19 5M5 5h14v14"/></>,
  plus: <><path d="M4 12h16M12 4v16"/></>,
  x: <><path d="m5 5 14 14M19 5 5 19"/></>,
  check: <><path d="m4 12 5 5L20 6"/></>,
  person: <><circle cx="12" cy="7.1" r="4.1"/><path d="M3.8 21c.25-4.35 3.2-7.22 8.2-7.22s7.95 2.87 8.2 7.22"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></>,
  menu: <><path d="M1 8h22M1 16h22"/></>,
  sun: <><circle cx="12" cy="12" r="5"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4.2 4.2l2.1 2.1m11.4 11.4 2.1 2.1M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></>,
  moon: <><path d="M20.9 14.6A9.4 9.4 0 0 1 9.4 3.1a9.4 9.4 0 1 0 11.5 11.5Z"/></>,
  grid: <><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></>,
  list: <><path d="M2 5h20M2 12h20M2 19h20"/></>,
  info: <><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6m0-10v.7"/></>,
};
export function Icon({ name, size = 18 }: { name: keyof typeof shapes; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes[name]}</svg>;
}
