import type { ReactNode } from 'react';

const symbols = {
  home: <path d="m3 10 9-7 9 7v10H14v-6h-4v6H3z"/>,
  person: <><circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/></>,
  contact: <><path d="M21 14a3 3 0 0 1-3 3h-6l-6 4v-4H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h13a3 3 0 0 1 3 3z"/><path d="M7 10h.2m4.6 0h.2m4.6 0h.2" strokeWidth="2.5"/></>,
  down: <path d="m6 9 6 6 6-6"/>,
  right: <path d="m9 6 6 6-6 6"/>,
  forward: <path d="M3 12h17m-6-6 6 6-6 6"/>,
  search: <><circle cx="10.5" cy="10.5" r="7.25"/><path d="m16 16 5 5"/></>,
  review: <><path d="M9 4H5v17h14V4h-4M9 2h6v4H9z" fill="none"/><path d="m8.5 13 2.5 2.5 5-5"/></>,
  reports: <path d="M5 2.5h9L19 8v13.5H5zM14 3v5h5M9 12h6m-6 4h6"/>,
  trends: <path d="M3 3v18h18M8 16v-5m5 5V5m5 11V8"/>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18M8 14h.2m4 0h.2m4 0h.2M8 17h.2m4 0h.2"/></>,
  info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.25"/></>,
  check: <path d="m4 12 5 5L20 6"/>,
  priority: <><path d="M12 3 22 20H2ZM12 9v4m0 3v.1"/></>,
  exclude: <path d="m6 6 12 12m0-12L6 18"/>,
  undo: <path d="m9 4-6 6 6 6M3 10h11a6 6 0 0 1 6 6v3"/>,
};

export function Icon({name,size=18}:{name:keyof typeof symbols;size?:number}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{symbols[name]}</svg>;
}

export function Wordmark() {
  return <a className="work-brand" href="/monitor/match/" aria-label="월드프레스레이더 홈">
    <span>월드프레스레이더<small lang="en">World Press Radar</small></span>
  </a>;
}

export function WorkTitle({section,children}:{section:string;children:ReactNode}) {
  return <header className="work-title">
    <nav aria-label="현재 위치">
      <a href="/monitor/match/" aria-label="홈"><Icon name="home" size={16}/></a>
      <Icon name="right" size={14}/><span aria-current="page">{section}</span>
    </nav>
    <h1>{children}</h1>
  </header>;
}
