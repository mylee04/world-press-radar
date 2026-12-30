import { EbookActions } from './press-ebook';
import { kst, reportRows } from '@/lib/foreign-monitor';
import { domesticHwpx, domesticReport, type ReportOptions } from '@/lib/domestic-report';
import { hwpxType } from '@/lib/domestic-report-hwpx';

function DomesticReport(props: ReportOptions) {
  const report = domesticReport(props);
  if (!report) return <div className="fm-warn">해당 기간에 승인된 국내 보도가 없습니다.</div>;
  function save() {
    if (!report) return;
    const href = URL.createObjectURL(new Blob([domesticHwpx(report,props.clips)], { type:hwpxType }));
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = report.filename;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 30000);
  }
  return <section className="fm-report kr-report" aria-label="국내 언론 보도 보고서">
    <style>{`
      .fm .kr-report {border-top: 4px solid #006960}
      .kr-report h2 {font-size: clamp(22px,3vw,29px); line-height: 1.3; padding-bottom: 7px}
      .kr-report .kr-report-summary {border-block: 1px solid #c4dcd6; color: #005951; padding: 12px 0; white-space: pre-wrap}
      .kr-report .kr-report-scope {color: #006960}
      .kr-report h3 {font-size: 16px; margin: 0}
      .kr-report .kr-overview h3 {color:#005951; break-after:avoid}
      .kr-report .kr-overview p {margin-top:6px; white-space:pre-wrap; line-height:1.75; overflow-wrap:anywhere}
      .kr-report article h3[data-urgent=true] {color:#973a1a}
      .kr-report article a {overflow-wrap:anywhere; word-break:break-all}
      .kr-report article > p:not(.fm-dim) {line-height:1.75}
      @media print {
        body:has(.kr-report) .article-storage-notice {display:none !important}
        .kr-report h2 {font-size: 18pt}
        .fm .kr-report {font-size: 11pt; border-radius: 0; border-top: 0}
        .fm .kr-report h3 {font-size: 12pt}
        .fm .kr-report article a,.fm .kr-report .fm-dim {font-size: 9pt}
        .kr-report .kr-report-summary {display: block; margin: 14px 0}
        .kr-report .kr-report-scope {padding: 8px 0; border-top: 3px solid #006960}
      }
    `}</style>
    <div className="fm-line kr-report-scope">
      <b>{report.issue}　/　{report.scope}</b>
      <div className="fm-tools">
        <EbookActions report={report} clips={props.clips}/>
        <button onClick={save}>한글 문서 저장 (.hwpx)</button>
        <button className="fm-primary" onClick={() => window.print()}>인쇄 / PDF 저장</button>
      </div>
    </div>
    <header>
      <h2>{report.title}</h2>
      <div className="fm-line"><span>{report.period}</span><span>{report.created}</span></div>
    </header>
    <strong className="kr-report-summary">{report.totals}</strong>
    {report.overview && <section className="kr-overview">
      <h3>주요 동향</h3>
      <p>{report.overview}</p>
    </section>}
    {report.items.map((item, i) => <article key={i}>
      <div className="fm-line"><h3 data-urgent={item.urgent}>{item.heading}</h3><span>{item.detail}</span></div>
      <p>{item.summary}</p>
      {item.link && <a href={item.link} target="_blank" rel="noopener noreferrer">{item.link}</a>}
      <p className="fm-dim">{item.signoff}</p>
    </article>)}
    {props.clips?.map((clip,i)=><article key={'plate'+i} style={{breakBefore:'page'}}>
      <div className="fm-line"><h3>{clip.title}</h3><span>{clip.source} · {clip.date} · {clip.page}</span></div>
      {clip.summary&&<p>{clip.summary}</p>}
      <img alt={clip.title} src={clip.image} style={{maxWidth:'100%',maxHeight:'185mm',objectFit:'contain'}}/>
    </article>)}
  </section>;
}

export function ForeignReport(props: ReportOptions & { domestic?: boolean }) {
  if (props.domestic) return <DomesticReport {...props} />;
  const {entries, demo, partial, label} = props;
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
