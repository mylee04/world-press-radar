import { kst, reportRows, type Entry } from '@/lib/foreign-monitor';

export function ForeignReport({ entries, demo, partial, label }: {
  entries: Entry[]; demo: boolean; partial: boolean; label: string;
}) {
  const rows = reportRows(entries, demo, partial);
  const days = rows.map(r => r.published.slice(0, 10)).sort();
  const groups = new Set(rows.map(r => r.group));
  return <section className="fm-report">
    <div className="fm-line">
      <b>{demo ? '가상 예시' : '내부 검토본'}{partial ? ' · 일부 자료' : ''}</b>
      <button onClick={() => window.print()}>인쇄 / PDF 저장</button>
    </div>
    <h2>{label || '외신 동향'}</h2>
    <p>발행일 {days[0]} ~ {days.at(-1)} · 작성 {kst(Date.now())} KST</p>
    <p>승인 {rows.length}건 · 기사군 {groups.size}개 · 긴급 {rows.filter(r => r.urgent === '긴급').length}건</p>
    <p className="fm-dim">같은 주소 또는 하루 안에 유사한 제목으로 보도된 기사를 묶었습니다. 원보도 여부는 별도 확인이 필요합니다.</p>
    {rows.map(row => <article key={row.url}>
      <div className="fm-line"><b>{row.urgent === '긴급' ? '[긴급] ' : ''}{row.source} · {row.country} · {row.language}</b>
        <span>{row.published} KST · 기사군 {row.group}</span></div>
      <p>{row.summary}</p>
      {!demo && <a href={row.url} target="_blank" rel="noopener noreferrer">{row.url}</a>}
      <p className="fm-dim">검수 {row.reviewer} · {row.checked} KST</p>
    </article>)}
  </section>;
}
