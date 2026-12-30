export function MonitorScope({domestic,match=false,sources=false,analysis=false}:{domestic:boolean;match?:boolean;sources?:boolean;analysis?:boolean}) {
  const path=match?'/monitor/match/':'/monitor/';
  return <nav className="monitor-scope" aria-label="모니터링 범위">
    <a href={path} aria-current={domestic&&!sources&&!analysis?'page':undefined}>국내 언론</a>
    <a href={path+'?scope=world'} aria-current={!domestic&&!sources&&!analysis?'page':undefined}>해외 언론</a>
    <a href="/monitor/analysis/" aria-current={analysis?'page':undefined}>정책·홍보 분석</a>
    <a href="/monitor/sources/" aria-current={sources?'page':undefined}>국내 매체 대조</a>
  </nav>;
}
