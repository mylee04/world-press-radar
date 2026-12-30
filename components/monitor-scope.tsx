export function MonitorScope({domestic,match=false}:{domestic:boolean;match?:boolean}) {
  const path=match?'/monitor/match/':'/monitor/';
  return <nav className="monitor-scope" aria-label="모니터링 범위">
    <a href={path} aria-current={domestic?'page':undefined}>국내 언론</a>
    <a href={path+'?scope=world'} aria-current={domestic?undefined:'page'}>해외 언론</a>
  </nav>;
}
