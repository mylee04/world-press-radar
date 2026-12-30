export function MonitorScope({domestic,match=false,sources=false,analysis=false,risk=false,quality=false,library=false}:{domestic:boolean;match?:boolean;sources?:boolean;analysis?:boolean;risk?:boolean;quality?:boolean;library?:boolean}) {
  const path=match?'/monitor/match/':'/monitor/';
  return <nav className="monitor-scope" aria-label="모니터링 범위">
    <a href={path} aria-current={domestic&&!sources&&!analysis&&!risk&&!quality&&!library?'page':undefined}>국내 언론</a>
    <a href={path+'?scope=world'} aria-current={!domestic&&!sources&&!analysis&&!risk&&!quality&&!library?'page':undefined}>해외 언론</a>
    <a href="/monitor/analysis/" aria-current={analysis?'page':undefined}>정책·홍보 분석</a>
    <a href="/monitor/risk/" aria-current={risk?'page':undefined}>위험 검수</a>
    <a href="/monitor/quality/" aria-current={quality?'page':undefined}>납품 검증</a>
    <a href="/monitor/library/" aria-current={library?'page':undefined}>전자책 서가</a>
    <a href="/monitor/sources/" aria-current={sources?'page':undefined}>국내 매체 대조</a>
  </nav>;
}
