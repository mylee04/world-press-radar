'use client';

import { useState } from 'react';
import type { AnalysisHit, AnalysisReport } from '@/lib/press-analysis';
import { kst } from '@/lib/foreign-monitor';
import { canonicalArticleUrl } from '@/lib/foreign-stories';
import { agencyComparison, elapsed, pickupGroups, pickupLag, releaseCsv, releaseImpact } from '@/lib/release-impact';

type Decision = (hit:AnalysisHit,result:'confirmed'|'rejected'|'candidate') => void;
type Props = {reports:AnalysisReport[];selectedId:string;demo:boolean;onDecision?:Decision};
type Impact = ReturnType<typeof releaseImpact>;
const statuses = {confirmed:'관련 확인',candidate:'검토 대기',rejected:'무관'};
const filters = {active:'확인·대기',candidates:'검토 대기',verified:'관련 확인',rejected:'무관'};

function download(items:Impact[], demo:boolean) {
  const url = URL.createObjectURL(new Blob([releaseCsv(items,demo)],{type:'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = (demo ? '가상예시-' : '')+'보도자료별-게재-집계.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),30000);
}

function Comparison({items,selectedId}: {items:Impact[];selectedId:string}) {
  const agencies = agencyComparison(items);
  return <details className="ri-compare">
    <summary>기관별 비교 · {agencies.length}개 기관, 보도자료 {items.length}건</summary>
    <p>기관별로 확인 기사가 있는 자료 수와 중복을 뺀 매체 수를 비교합니다. 배포일, 관찰 기간, 수집 범위와 검수 진행률에 따라 차이가 납니다.</p>
    {agencies.map(a => <section key={a.name}>
      <h4>{a.name}</h4>
      <div className="ri-facts">
        <span>관련 보도 확인 <b>{a.picked}/{a.records.length}건</b></span>
        <span>확인 매체 <b>{a.outlets.confirmed.length}곳</b></span>
        <span>후보만 있는 매체 <b>{a.outlets.pending.length}곳</b></span>
        <span>첫 게재 소요 시간 중앙값 <b>{elapsed(a.median)}</b> ({a.timed}건 기준)</span>
      </div>
      {a.records.map(item => <div key={item.report.id} className="ri-record">
        <div><strong>{item.report.id === selectedId && <em>선택</em>}{item.report.name}</strong>
          <small>{kst(item.report.start)} ~ {kst(item.report.end)} KST</small></div>
        <div>확인 {item.verified.length}건 · {item.outlets.confirmed.length}곳
          <small>후보만 있는 매체 {item.outlets.pending.length}곳 · 검토 대기 {item.candidates.length}건</small>
          <small>첫 게재까지 {elapsed(item.first)}</small></div>
      </div>)}
    </section>)}
  </details>;
}

function Evidence({hit,report,demo,onDecision}:Pick<Props,'demo'|'onDecision'> & {hit:AnalysisHit;report:AnalysisReport}) {
  const {article} = hit.row;
  const lag = pickupLag(report,hit);
  const evidence = [
    hit.terms.length && '일치 표현 ‘'+hit.terms.join('’, ‘')+'’',
    hit.score !== null && Number.isFinite(hit.score) && '의미 유사도 '+hit.score.toFixed(3),
    hit.profile && '프로필 '+hit.profile,
  ].filter(Boolean);
  return <article className="ri-item">
    <div>
      <div className="ri-meta">
        <em className={'ri-'+hit.relevant}>{statuses[hit.relevant]}</em>
        <strong>{article.source || '매체 미상'}</strong>
        <span>{lag === null ? '배포 후 게재 시각 미확인' : kst(report.start+lag)+' KST · 배포 후 '+elapsed(lag)}</span>
      </div>
      {!demo && canonicalArticleUrl(article.url) ?
        <a href={article.url} target="_blank" rel="noopener noreferrer">{article.title}</a> : article.title}
      <p>{evidence.join(' · ') || '일치 근거 미기록'}</p>
      {hit.reviewer && <p>최근 판정 · {hit.reviewer}{hit.reviewedAt && ' · '+kst(hit.reviewedAt)+' KST'}</p>}
    </div>
    {onDecision && <div className="ri-buttons" role="group" aria-label={article.source+' '+article.title+' 관련성 판정'}>
      {hit.relevant !== 'confirmed' && <button type="button" onClick={() => onDecision(hit,'confirmed')}>관련 확인</button>}
      {hit.relevant !== 'rejected' && <button type="button" onClick={() => onDecision(hit,'rejected')}>무관</button>}
      {hit.relevant !== 'candidate' && <button type="button" onClick={() => onDecision(hit,'candidate')}>판정 취소</button>}
    </div>}
  </article>;
}

function Pickups({item,demo,onDecision}:Pick<Props,'demo'|'onDecision'> & {item:Impact}) {
  const [filter,setFilter] = useState<keyof typeof filters>('active');
  const [limit,setLimit] = useState(4);
  const groups = pickupGroups(item[filter]);
  return <section className="ri-pickups">
    <h4>기사별 근거와 검수</h4>
    <div className="ri-buttons" role="group" aria-label="판정별 기사">
      {(Object.keys(filters) as (keyof typeof filters)[]).map(f => <button type="button" key={f}
        aria-pressed={f===filter} onClick={() => {setFilter(f);setLimit(4);}}>{filters[f]} {item[f].length}</button>)}
    </div>
    <p>같은 링크나 24시간 안에 나온 같은 제목을 묶습니다. 기사 제목에 등록한 표현이 있거나 의미 유사도가 0.65 이상이면 검토 대상으로 올립니다.</p>
    {!groups.length && <p role="status">이 분류에 해당하는 기사가 없습니다.</p>}
    {groups.slice(0,limit).map(hits => {
      const evidence = (hit:AnalysisHit) => <Evidence key={hit.row.article.url} hit={hit}
        report={item.report} demo={demo} onDecision={onDecision}/>;
      return <div key={hits[0].row.article.url} className="ri-group">
        {evidence(hits[0])}
        {hits.length>1 && <details><summary>같은 묶음의 다른 기사 {hits.length-1}건</summary>
          {hits.slice(1).map(evidence)}
        </details>}
      </div>;
    })}
    {groups.length>limit && <button type="button" onClick={() => setLimit(limit+8)}>
      {Math.min(8,groups.length-limit)}개 묶음 더 보기</button>}
  </section>;
}

export function ReleaseImpact({reports,selectedId,demo,onDecision}:Props) {
  const items = reports.filter(r => r.kind==='release').map(releaseImpact);
  const selected = items.find(item => item.report.id===selectedId);
  if (!selected) return null;
  const {verified,candidates,groups,outlets,bands,first,untimed} = selected;
  return <section className="ri" aria-label="보도자료 게재 현황">
    <div className="ri-head">
      <h3>{demo && '가상 예시 · '}보도자료 게재 현황</h3>
      <button type="button" onClick={() => download(items,demo)}>보도자료 {items.length}건 집계 CSV</button>
    </div>
    <div className="ri-metrics">
      <div>확인 매체<strong>{outlets.confirmed.length}곳</strong>관련 확인 {verified.length}건</div>
      <div>후보만 있는 매체<strong>{outlets.pending.length}곳</strong>전체 검토 대기 {candidates.length}건</div>
      <div>확인 기사 묶음<strong>{groups}개</strong>같은 제목·URL 기준</div>
      <div>첫 게재까지<strong>{elapsed(first)}</strong>확인 기사 기준</div>
    </div>
    <p>관찰 범위 안에서 담당자가 관련성을 확인한 기사만 실적에 반영합니다. 배포 효과나 실제 독자 수는 이 수치로 판단할 수 없습니다.</p>
    {!!verified.length && <div className="ri-bands">
      <strong>배포 후 게재 시간</strong>
      {bands.map(b => <span key={b.label}>{b.label} <b>{b.count}건</b></span>)}
      {!!untimed && <span>미확인 {untimed}건</span>}
    </div>}
    <details><summary>매체 명단과 집계 기준</summary>
      <p><b>관련 확인</b>　{outlets.confirmed.join(' · ') || '없음'}</p>
      <p><b>후보만 있는 매체</b>　{outlets.pending.join(' · ') || '없음'}</p>
      <p>매체명은 공백과 대소문자를 통일한 뒤 한 번씩 셉니다. 이름을 알 수 없는 매체는 매체 수에서 뺍니다. 한 매체에 확인 기사와 검토 대기 기사가 함께 있으면 확인 매체로 집계합니다.</p>
      <p>배포 시각부터 관련 확인 기사의 발행 시각까지 계산합니다. 관찰 기간 안의 발행 시각을 확인할 수 없는 기사는 시간 계산에서 제외합니다.</p>
    </details>
    <Comparison items={items} selectedId={selectedId}/>
    <Pickups key={selectedId} item={selected} demo={demo} onDecision={onDecision}/>
  </section>;
}
