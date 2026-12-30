'use client';

import { useMemo, useState } from 'react';
import { kst, languageNames, today } from '@/lib/foreign-monitor';
import { canonicalArticleUrl } from '@/lib/foreign-stories';
import type { AnalysisHit } from '@/lib/press-analysis';
import {
  policyCoverage, policyCoverageCsv, policyTone, policyViews, toneLabels,
  type PolicyCoverageData, type PolicyView,
} from '@/lib/policy-coverage';

type Props = {
  hits: AnalysisHit[];
  demo: boolean;
  topic?: string;
  onDecision?: (hit:AnalysisHit, result:AnalysisHit['relevant'])=>void;
};
type Controls = Pick<Props,'demo'|'onDecision'>;
type Country = PolicyCoverageData['countries'][number];

function download(data:PolicyCoverageData,demo:boolean,topic?:string) {
  const url=URL.createObjectURL(new Blob([policyCoverageCsv(data,demo,topic)],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=(demo?'예시-':'')+'정책-국가별-보도-'+today()+'.csv';
  link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),30000);
}

function Evidence({hit,demo,onDecision}:Controls & {hit:AnalysisHit}) {
  const {article} = hit.row;
  const at = Date.parse(article.publicationDatetime);
  const grounds = [
    hit.terms.length ? '일치어 ‘'+hit.terms.join('’, ‘')+'’' : '',
    hit.score!==null && Number.isFinite(hit.score) ? '주제 유사도 '+hit.score.toFixed(2) : '',
  ].filter(Boolean).join(' · ');
  return <div className="pc-evidence">
    <div><b>{policyViews[hit.relevant]}</b>　{article.source||'매체 미확인'} · {languageNames[article.language]||article.language||'언어 미확인'} · {Number.isFinite(at)?kst(at)+' KST':'발행 시각 미확인'}</div>
    <div className="pc-headline">
      {!demo && canonicalArticleUrl(article.url)
        ? <a href={article.url} target="_blank" rel="noopener noreferrer"><bdi>{article.title}</bdi> ↗</a>
        : <bdi>{article.title}</bdi>}
    </div>
    <div>{grounds||'주제 일치 근거 미확인'} · 논조 {toneLabels[policyTone(hit)]} · 프로필 {hit.profile}</div>
    {hit.reviewer && <div>판정 기록 · {hit.reviewer}{hit.reviewedAt && ' · '+kst(hit.reviewedAt)+' KST'}</div>}
    {onDecision && <div className="pc-actions" role="group" aria-label={article.source+' 정책 관련성 판정'}>
      {hit.relevant!=='confirmed'&&<button type="button" onClick={()=>onDecision(hit,'confirmed')}>관련 확정</button>}
      {hit.relevant!=='rejected'&&<button type="button" onClick={()=>onDecision(hit,'rejected')}>제외</button>}
      {hit.relevant!=='candidate'&&<button type="button" onClick={()=>onDecision(hit,'candidate')}>후보로 복원</button>}
    </div>}
  </div>;
}

function CountryRow({country:c,...controls}:Controls&{country:Country}) {
  const [limit,setLimit]=useState(5);
  return <details className="pc-country">
    <summary>
      <strong>{c.name}</strong>
      <span>기사 <b>{c.articles}</b>건 · 매체 {c.sources}개</span>
      <span>기사군 <b>{c.stories.length}</b>개</span>
      <span>{c.assessed?<><b>부정 {c.tones.negative}</b> / 분석 {c.assessed}개</>:'논조 미분석'}</span>
    </summary>
    <div className="pc-breakdown">
      관련 확정 {c.confirmed}건 · 검토 후보 {c.articles-c.confirmed}건
      <p>기사군별 추정　긍정 {c.tones.positive} · 부정 {c.tones.negative} · 혼재 {c.tones.mixed} · 유보 {c.tones.undecided} · 미분석 {c.tones.unknown}</p>
    </div>
    {c.stories.slice(0,limit).map((story,index)=><div className="pc-story" key={story.evidence[0].row.article.url}>
      <b>기사군 {index+1} · {story.evidence.length}건 · {toneLabels[story.tone]}</b>
      {story.evidence.map(hit=><Evidence key={hit.row.article.url} hit={hit} {...controls}/>)}
    </div>)}
    {c.stories.length>limit&&<button type="button" onClick={()=>setLimit(limit+5)}>기사군 더 보기</button>}
  </details>;
}

export function PolicyCoverage({hits,demo,topic,onDecision}:Props) {
  const [view,setView]=useState<PolicyView>('included');
  const [limit,setLimit]=useState(8);
  const data=useMemo(()=>policyCoverage(hits,view),[hits,view]);
  const {countries,counts,rejected,domestic,foreign,unknown}=data;
  const foreignCountries=countries.filter(c=>c.code&&c.code!=='KR').length;
  return <section aria-label="정책별 국내외 보도 비교" className="pc-panel">
    <div className="pc-head">
      <h3>국내외 보도 비교 {demo&&<small>가상 예시</small>}</h3>
      {!!countries.length&&<button type="button" onClick={()=>download(data,demo,topic)}>국가별 집계 CSV</button>}
    </div>
    <div role="group" aria-label="정책 관련성 필터" className="pc-actions">
      {(Object.keys(policyViews) as PolicyView[]).map(v=><button type="button" key={v} aria-pressed={view===v}
        onClick={()=>{setView(v);setLimit(8);}}>{policyViews[v]} {counts[v]}건</button>)}
    </div>
    <p className="pc-note">비교 대상은 관련 확정과 검토 후보를 합한 값입니다. 정책 관련성 판정은 원래의 기사 선정과 별개입니다.</p>
    {view==='rejected'?<>
      <p role="status">제외한 {rejected.length}건은 국가별 집계에서 빠집니다.</p>
      {rejected.slice(0,limit).map(hit=><Evidence key={hit.row.article.url} hit={hit} demo={demo} onDecision={onDecision}/>)}
      {rejected.length>limit&&<button type="button" onClick={()=>setLimit(limit+8)}>제외 기사 더 보기</button>}
    </>:countries.length?<>
      <div className="pc-counts" role="status">
        <b>국내 {domestic}건</b><b>해외 {foreign}건 · {foreignCountries}개국</b>
        {!!unknown&&<b>소재국 미확인 {unknown}건</b>}
      </div>
      <p className="pc-note">매체 소재국을 열면 기사와 선별 근거를 볼 수 있습니다. 부정은 모델이 부정적으로 추정한 기사군 수입니다.</p>
      {countries.slice(0,limit).map(country=><CountryRow key={country.code||'unknown'} country={country} demo={demo} onDecision={onDecision}/>)}
      {countries.length>limit&&<button type="button" onClick={()=>setLimit(limit+8)}>국가 더 보기</button>}
      <details className="pc-method">
        <summary>집계 방법과 한계</summary>
        <p>선택한 자료의 중복 주소를 제거하고 매체 소재국별로 집계합니다. 소재국이 불확실하면 따로 표시합니다. 매체 수는 이름 기준이며 이름이 없는 기사는 매체 수에서 제외합니다.</p>
        <p>같은 국가에서 24시간 안에 같은 언어로 나온 제목이 일치하면 전재 후보로 묶습니다. 번역된 보도나 국가 간 전재는 별개로 셉니다.</p>
        <p>논조 분석 분모에는 한 건 이상 분석한 기사군과 판정 유보를 포함합니다. 긍정과 부정이 함께 나온 기사군은 혼재로만 셉니다. 논조는 정책에 대한 찬반이나 국민 여론을 뜻하지 않습니다. 주제 유사도는 확률이 아닙니다.</p>
      </details>
    </>:<p role="status">이 분류에 해당하는 기사가 없습니다.</p>}
  </section>;
}
