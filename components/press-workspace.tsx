'use client';

import { Icon, WorkTitle } from './work-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useArticleFilters } from './article-filters';
import { articleTopic } from '@/lib/press-insights';
import { countryFilterName, type ArticleField } from '@/lib/article-filters';
import { inferArticleLanguage } from '@/lib/foreign-language';
import { domesticPublishers, publisherFor } from '@/lib/domestic-publishers';
import type { Board } from '@/lib/press-briefing';
import { PressHistory } from './press-history';
import { PressBriefings } from './press-briefings';
import { PressLearning } from './press-learning';
import { PressAlerts } from './press-alerts';
import { PressTrends } from './press-trends';
import type { trendView } from '@/lib/press-trends';
import { PressInsights } from './press-insights';
import { domesticPresets, isDomesticInput } from '@/lib/domestic-profile';
import { agencyCriteria } from '@/lib/agency-presets';
import { editions, editionWindow, type Edition } from '@/lib/domestic-desk';
import preview from '@/data/domestic-preview.json';
import benchmark from '@/data/foreign-seoul-benchmark.json';
import { isKorea, kst, languageNames, readBatch, terms, today, type Batch } from '@/lib/foreign-monitor';
import {
  articleText, feedbackReason, releaseThreshold, scoreRows, semanticInput, choices, domesticVersion, evidenceCsv, lastChoice, parseCriteria, screeningVersion, selectedRow,
  type Choice, type Criteria, type Match, type Screened, type Watch,
} from '@/lib/press-match';
import { useCustomerAccess } from './customer-access-provider';
import { ForeignDesk } from './foreign-desk';
import { PressTrial, TrialSteps } from './press-trial';

type Portal = {access?:'manager'|'editor'|'viewer';trends?:ReturnType<typeof trendView>[];rss:boolean; list:{id:string;name:string;auto:boolean}[];watch:Watch|null};
type Form = Record<keyof Criteria,string>;
type Draft = {batch:Batch; title:string; edition:Edition; day:string; reviewer?:string};
type Command = Record<string,unknown>;
const presets=[agencyCriteria.gunpo,agencyCriteria.chungnam,...domesticPresets.slice(1)];
const labels = {keywords:'기관명·검색어',context:'지역·정책 단서',topics:'관심 주제',releasePhrases:'보도자료 핵심 문구',anchors:'기관·사업명 단서',ambiguous:'동명이인·약어 등 모호한 표현',exclusions:'제외 표현',alerts:'주의 표현'};
const categories = {candidate:'관련 후보',review:'확인 필요',exclude:'제외'};
const queues = ['검토 대기','주의','선정','제외','전체'] as const;
type Queue = typeof queues[number];

const sourceField:ArticleField<Screened> = {
  id:'source', label:'매체', value:r=>r.article.source || '매체 미확인',
};
const detailField:ArticleField<Screened> = {
  id:'detail', label:'상세 분류',
  value:({match:m})=>[
    m.hit ? '검색어 일치' : m.kind !== 'exclude' ? '간접 후보' : '',
    m.tone==='부정 가능성' ? '부정 추정' : '',
    m.urgent ? '주의 표현' : '',
    m.release ? '보도자료 유사' : '',
  ].filter(Boolean),
};
const regionField:ArticleField<Screened> = {
  id:'region', label:'매체 권역', value:r=>publisherFor(r.article.source)?.region || '미분류',
  hint:'매체의 취재권역입니다. 전국 매체가 보도한 지역 기사도 보려면 전국을 함께 선택하세요.',
};
const topicField:ArticleField<Screened> = {
  id:'topic', label:'주제', value:r=>articleTopic(r).topic,
};
const foreignFields:ArticleField<Screened>[] = [
  {id:'country',label:'매체 소재국',value:r=>countryFilterName(r.article.sourceCountry)},
  sourceField,
  {id:'language',label:'기사 언어',value:r=>inferArticleLanguage(r.article).code, display:key=>languageNames[key] || key},
  detailField,
];
const overseas = {...benchmark.profile,name:'서울시 외신'};
const date = (at:string)=>kst(Date.parse(at));
function fields(c:Criteria):Form {
  return {name:c.name,context:c.context?.join(', ')||'',keywords:c.keywords.join(', '),topics:c.topics.join('\n'),
    releasePhrases:c.releasePhrases?.join('\n')||'',anchors:c.anchors?.join(', ')||'',ambiguous:c.ambiguous?.join(', ')||'',
    exclusions:c.exclusions.join(', '),alerts:c.alerts.join(', ')};
}
function parseForm(v:Form,domestic:boolean) {
  return parseCriteria({name:v.name,...(domestic?{context:terms(v.context)}:{}),keywords:terms(v.keywords),topics:v.topics.split('\n').map(t=>t.trim()).filter(Boolean),
    releasePhrases:v.releasePhrases.split('\n').map(t=>t.trim()).filter(Boolean),anchors:terms(v.anchors),ambiguous:terms(v.ambiguous),
    alerts:terms(v.alerts),exclusions:terms(v.exclusions)});
}
function isPending(r:Screened) {return lastChoice(r)==='reset' && r.match.kind!=='exclude';}
function isAlert(r:Screened) {return lastChoice(r)==='priority' || (isPending(r)&&!!r.match.urgent);}
function saveReport(w:Watch) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([evidenceCsv(w)],{type:'text/csv;charset=utf-8'}));
  a.download='wpr-internal-'+today()+'.csv';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
async function request<T>(domestic:boolean,id:string, command?:Command):Promise<T> {
  const res=await fetch('/api/customer/press/?scope='+(domestic?'kr':'world')+(id?'&id='+encodeURIComponent(id):''),{
    cache:'no-store',...(command?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)}:{}),
  });
  const json=await res.json().catch(()=>null);
  if(!res.ok||!json) throw Error(res.status===401?'로그인이 필요합니다.':json?.message||'선별 서버에 연결할 수 없습니다.');
  return json;
}

function DeskLink({domestic}:{domestic:boolean}) {
  return <a className="pm-desk-link" title="기사 검색·검수" href={domestic?'/monitor/':'/monitor/?scope=world'}>
    <Icon name="search" size={19}/><span>기사 검색·검수</span>
  </a>;
}

function Results({watch,local,busy,decide,openDesk,demo=false,guided=false,pendingBrief,trends,access,paused}:{
  guided?:boolean;
  access?:Portal['access']; paused?:boolean;
  trends?:Portal['trends'];
  pendingBrief?:{current:boolean};
  watch:Watch;local:boolean;busy:boolean;decide:(command:Command)=>void;demo?:boolean;openDesk:(rows:Screened[],edition:Edition,day:string,reviewer?:string)=>void;
}) {
  const [view,setView]=useState<'review'|'reports'|'insights'>('review');
  const [activeQueues,setQueues]=useState<Queue[]>(['검토 대기']);
  const [multi,setMulti]=useState(false);
  // Keep the name across filter resets and tabs without rerendering up to
  // 200 article rows for each keystroke.
  const reviewer=useRef(demo?'시연 담당자':'');
  const restoreReviewer=useCallback((input:HTMLInputElement|null)=>{
    if(input)input.value=reviewer.current;
  },[]);
  const [limit,setLimit]=useState(12);
  const scan=watch.scan;
  const domestic=isDomesticInput(watch.input);
  const [edition,setEdition]=useState<Edition>('전체');
  const [day,setDay]=useState(()=>{
    const times=watch.rows.filter(r=>r.match.kind!=='exclude').map(r=>Date.parse(r.article.publicationDatetime)).filter(Number.isFinite);
    return times.length?kst(Math.max(...times)+6*3600000).slice(0,10):today();
  });
  function selectQueue(key:Queue) {
    setQueues(current=>{
      if (!multi || key==='전체' || current.includes('전체')) return [key];
      if (!current.includes(key)) return [...current,key];
      return current.length===1 ? ['전체'] : current.filter(k=>k!==key);
    });
    setLimit(12);
  }
  const matches:Record<Queue,(r:Screened)=>boolean>={
    '검토 대기': isPending,
    '주의': r=>isAlert(r)&&!watch.riskSummary?.dismissed.includes(r.article.url),
    '선정': selectedRow,
    '제외': r=>!isPending(r)&&!selectedRow(r),
    '전체': ()=>true,
  };
  const reviewing=view==='review';
  const inReports=view==='reports';
  const inQueue=(r:Screened)=>activeQueues.some(key=>matches[key](r));
  const within=(ed:Edition)=>{
    const period=editionWindow(ed,day);
    return (r:Screened)=>{
      if (!domestic || ed==='전체') return true;
      const at=Date.parse(r.article.publicationDatetime);
      return !!period && at>=period.start && at<period.end;
    };
  };
  const currentPeriod=within(edition);
  const fields=domestic ? [sourceField,...(demo?[]:[regionField]),topicField,detailField] : foreignFields;
  const facets=useArticleFilters(watch.rows,fields,watch.rows,
    r=>currentPeriod(r)&&(reviewing?inQueue(r):isPending(r)||selectedRow(r)));
  const rows=facets.rows.filter(currentPeriod);
  const pending=rows.filter(isPending);
  const chosen=rows.filter(selectedRow);
  const outside=demo?watch.rows.filter(selectedRow).length-chosen.length:0;
  const alerts=rows.filter(matches['주의']);
  const reviewed=rows.filter(r=>lastChoice(r)!=='reset');
  const reviewedProposals=reviewed.filter(r=>r.match.kind!=='exclude');
  const reviewedExcluded=reviewed.filter(r=>r.match.kind==='exclude');
  const visible=rows.filter(inQueue).sort((a,b)=>Number(isAlert(b))-Number(isAlert(a)) ||
    Number(!!b.match.hit)-Number(!!a.match.hit) ||
    Number(b.match.kind==='candidate')-Number(a.match.kind==='candidate') ||
    (b.match.release?.similarity??-1)-(a.match.release?.similarity??-1) ||
    (b.match.similarity??-1)-(a.match.similarity??-1));
  const [needReviewer,setNeedReviewer]=useState(false);
  const periodFilter=domestic&&<details className="pm-filter">
    <summary>
      <Icon name="calendar" size={18}/>
      <span>{edition==='전체'?'전체 기간':day+' '+edition}</span>
      <Icon name="down" size={16}/>
    </summary>
    <div className="pm-period-options">
      <section className="pm-issues" aria-label="발행 시간별 검토 목록">
        <label>수동 검토일 (고정 시간 · KST)<input type="date" value={day} onChange={e=>{setDay(e.target.value);setLimit(12);}}/></label>
        {editions.map(ed=>{
          const set=facets.rows.filter(within(ed));
          return <button key={ed} aria-pressed={ed===edition} disabled={ed!=='전체'&&!editionWindow(ed,day)}
            onClick={e=>{setEdition(ed);setLimit(12);e.currentTarget.closest('details')?.removeAttribute('open');}}>
            <b>{ed} · 대기 {set.filter(isPending).length}건</b>
            <span>{ed==='전체'?'보관 중인 모든 날짜':ed==='조간'?'전날 18시부터 당일 08시 전':'당일 08시부터 18시 전'}</span>
          </button>;
        })}
      </section>
    </div>
  </details>;
  const filterBar = <div className="pm-review-head">
    {facets.controls({
      before:periodFilter,
      count:reviewing ? visible.length : pending.length+chosen.length,
      extraActive:edition!=='전체' || (reviewing && activeQueues.length>1),
      onChange:()=>setLimit(12),
      onReset:()=>{
        setEdition('전체');
        setQueues(['검토 대기']);
        setMulti(false);
      },
      after:reviewing&&(
        <div className="fm-tools">
          <label className="pm-by">검수자<input ref={restoreReviewer} placeholder={demo?'체험용 이름':'이름 또는 업무 ID'} maxLength={50}
            defaultValue={demo?'시연 담당자':''} onChange={e=>{reviewer.current=e.target.value;if(needReviewer)setNeedReviewer(false);}}/></label>
          <button disabled={!chosen.length||busy} className="fm-primary" onClick={()=>openDesk(chosen,edition,day,demo?reviewer.current:undefined)}>
            선정 {chosen.length}건 {demo?'보고서 만들기':'검수실로'} <Icon name="forward" size={17}/>
          </button>
        </div>
      ),
    })}
  </div>;
  return <>
    {watch.running && <p role="status" className="fm-warn">새 기사를 읽고 관심 주제와 비교하고 있습니다. 완료되면 결과가 갱신됩니다.</p>}
    {watch.error && <p role="alert" className="fm-warn">{watch.lastAttempt && date(watch.lastAttempt)+' KST · '}{watch.error}</p>}
    {!guided&&<div className="pm-view-bar">
      {domestic&&<div className="pm-tasks" role="group" aria-label="국내 기사 업무">
        <button type="button" aria-pressed={reviewing} onClick={()=>setView('review')}><Icon name="review" size={21}/>기사 검토</button>
        <button type="button" aria-pressed={inReports} onClick={()=>setView('reports')}><Icon name="reports" size={21}/>조간·석간 보고서</button>
        <button type="button" aria-pressed={view==='insights'} onClick={()=>setView('insights')}><Icon name="trends" size={21}/>보도 동향</button>
      </div>}
      <DeskLink domestic={domestic}/>
    </div>}
    {domestic&&!guided&&<PressBriefings visible={inReports} pending={pendingBrief} watch={watch} demo={demo} local={local}
      loadClips={q=>request(true,watch.id,{...q,op:'plates',action:'brief',id:watch.id})}
      send={q=>request<Board>(true,watch.id,{...q,action:'brief',id:watch.id})}/>}
    {!scan&&!inReports&&!watch.running&&!watch.error&&<p className="pm-empty">아직 수집 기록이 없습니다. 지금 선별을 눌러 기사를 조회하세요.</p>}
    {scan && <>
      <div className="pm-scan-status">
        {!demo&&!inReports&&<details className="pm-summary">
          <summary>{local?'파일 분석':'최근 수집'} {date(scan.at)} KST · 검토 대상 {scan.matched}건{scan.fresh!==undefined?' · 신규 '+scan.fresh+'건':''}</summary>
          <p>분석 {scan.input}건 · 자동 제외 {scan.excluded}건</p>
          {domestic && scan.feeds.length>0 && <a className="pm-outlets" href="/monitor/sources/" target="_blank" rel="noopener noreferrer">국내 매체 대조 ↗</a>}
          {!!scan.feeds.length && <details><summary>{domestic?'국내 매체':'피드'} {scan.feeds.filter(f=>f.status==='ok').length}/{scan.feeds.length}개 수집</summary>
            <ul>{scan.feeds.map(f=><li key={f.source}>{domestic?publisherFor(f.source)?.region||'국내':f.country} · {f.source} ({f.status==='ok'?f.count+'건':f.status})
              {!!f.overflow&&' · 처리 한도 초과 '+f.overflow+'건'}{f.gap&&' · 직전 수집과 연속성 확인 필요'}</li>)}</ul>
          </details>}
        </details>}
        {!inReports&&scan.feeds.some(f=>f.overflow||f.gap)&&<p className="fm-warn">누락 가능성이 있습니다. 최근 수집에서 해당 매체를 확인하세요.</p>}
        {!inReports&&(watch.trimmed || scan.partial) && <p className="fm-warn">
          {scan.partial && '일부 자료만 분석했습니다. '}{watch.trimmed && '기한 또는 보관 한도를 넘긴 기사가 있습니다.'}
        </p>}
        {!local&&!!watch.riskSummary?.pending&&<p className="pm-risk-link">
          <a href={'/monitor/risk/?profile='+encodeURIComponent(watch.id)}>위험 검수 대기 {watch.riskSummary.pending}건 보기</a>
        </p>}
        {domestic&&!local&&<PressAlerts key={access} watch={watch} local={local} demo={demo} paused={paused}/>}
      </div>
      {demo&&reviewing&&<TrialSteps step={1}/>}
      {!inReports&&filterBar}
      {demo&&reviewing&&outside>0&&<p className="fm-warn" role="status">현재 필터 밖의 선정 기사 {outside}건은 보고서에서 빠집니다. 모두 포함하려면 필터를 초기화하세요.</p>}
      {!domestic && alerts.length>0 && <div className="pm-alert-strip" role="status">
        <strong>주의 {alerts.length}건</strong> <span>주의 표현이 있거나 담당자가 긴급으로 지정한 보도가 있습니다.</span>
        <button onClick={()=>{setQueues(['주의']);setLimit(12);}}>주의 기사 보기</button>
      </div>}
      {domestic && view==='insights'&&<>
        <PressTrends watch={watch} trends={local?undefined:trends} demo={demo}/>
        {pending.length+chosen.length>0?<PressInsights rows={rows.filter(r=>isPending(r)||selectedRow(r))} demo={demo}/>:
          <p className="pm-empty">선택한 조건에 검토 대기 또는 선정된 기사가 없습니다.</p>}
      </>}
      <section className="pm-review" hidden={!reviewing} aria-label="검토 목록">
        <div className="pm-list-bar">
          <div className="pm-status-bar">
            <div className="pm-queues" role="group" aria-label="기사 분류">
              {queues.map(k=><button key={k} aria-pressed={activeQueues.includes(k)}
                onClick={()=>selectQueue(k)}>{k} <b>{rows.filter(matches[k]).length}</b></button>)}
            </div>
            <label className="fm-check pm-multiple"><input type="checkbox" checked={multi}
              onChange={e=>{setMulti(e.target.checked);setQueues([activeQueues[0]]);setLimit(12);}}/>상태 복수 선택</label>
          </div>
          {demo&&<p className="fm-dim" role="status"><Icon name="info" size={17}/>{chosen.length?
            '선정한 '+chosen.length+'건으로 보고서를 만들어 보세요.':'관련 또는 긴급을 눌러 가상 기사를 골라 보세요.'}</p>}
          {!demo&&local&&<p className="fm-dim"><Icon name="info" size={17}/>파일 판정은 이 탭에서만 유지됩니다. 필요한 기록은 사본으로 저장하세요.</p>}
        </div>
        {needReviewer&&<p role="alert" className="fm-warn">판정을 남기려면 검수자 이름 또는 업무 ID를 입력하세요.</p>}
        {!!reviewed.length&&<div className="pm-checkpoint">
          <b>검수 결과</b>
          <span>추천 검수 {reviewedProposals.length}건 중 선정 {reviewedProposals.filter(selectedRow).length}건</span>
          <span>자동 제외 검수 {reviewedExcluded.length}건 중 복원 {reviewedExcluded.filter(selectedRow).length}건</span>
        </div>}
        {!visible.length && <div className="pm-empty">
          {rows.length ? <>현재 상태에 해당하는 기사가 없습니다. <button onClick={()=>selectQueue('전체')}>전체 {rows.length}건 보기</button></> :
            '선택한 조건에 맞는 기사가 없습니다. 기간이나 필터를 조정하세요.'}
        </div>}
        {!!visible.length&&<div className="pm-columns" aria-hidden="true">
          <span>선별 결과</span><span>기사 제목</span><span>매체명</span><span>보도 일시 (KST)</span><span>기사 판정</span><span>상세</span>
        </div>}
        {visible.slice(0,limit).map(r=>{
          const {article:a,match:m}=r;
          const last=lastChoice(r);
          function action(c:Choice){
            if(last===c)return null;
            const icon={include:'check',priority:'priority',exclude:'exclude',reset:'undo',follow:null,mute:null} as const;
            const symbol=icon[c];
            return <button type="button" data-choice={c} key={c} disabled={busy||r.decisions.length>=20} onClick={event=>{
              if(!reviewer.current.trim()){setNeedReviewer(true);document.querySelector<HTMLInputElement>('.pm-by input')?.focus();return;}
              const reason=event.currentTarget.closest('article')?.querySelector<HTMLInputElement>('.pm-reason-field')?.value||'';
              decide({action:'decision',url:a.url,at:r.at,version:r.decisions.length,choice:c,reviewer:reviewer.current,reason});
            }}>{symbol&&<Icon name={symbol} size={16}/>}{choices[c]}</button>;
          }
          return <article className="pm-row" key={a.url+'-'+r.decisions.length}>
            <div className="pm-status">
              <b data-kind={last==='reset'?m.kind:last}>{last==='reset'?categories[m.kind]:choices[last]}</b>
            </div>
            <h3>
              {isAlert(r)&&<strong className="pm-alert"><Icon name="priority" size={16}/>주의 {m.urgent}</strong>}
              {demo?<bdi>{a.title}</bdi>:<a href={a.url} target="_blank" rel="noopener noreferrer"><bdi>{a.title}</bdi> ↗</a>}
            </h3>
            <span className="pm-outlet">{domestic?a.source:[a.sourceCountry||'소재국 미확인',a.source,languageNames[a.language]||a.language||'언어 미확인'].join(' · ')}</span>
            <span className="pm-time">{a.publicationDatetime
              ? <time dateTime={a.publicationDatetime}>{date(a.publicationDatetime).replaceAll('-','.')}<span> KST</span></time>
              :'발행 시각 미확인'}</span>
            <div className="pm-act">
              {action('include')}{action('priority')}{action('exclude')}{action('reset')}
            </div>
            <details className="pm-explain">
              <summary title="선별 근거와 판정 메모">
                <span>선별 근거 · 판정 메모{r.decisions.length?' · 이력 '+r.decisions.length+'건':''}</span>
                <Icon name="down" size={20}/>
              </summary>
              <div className="pm-explanation">
                <b>선별 근거와 판정 메모</b>
                <div className="pm-reasons">
                  {m.hit?<span>검색어 · {m.hit}</span>:m.kind!=='exclude'&&<span>간접 후보 · 대상 확인 필요</span>}
                  {m.context&&<span>지역·정책 · {m.context}</span>}
                  {m.release&&<span>보도자료 유사도 {m.release.similarity.toFixed(2)} · {m.release.phrase} · 단서 {m.release.anchor}</span>}
                  {m.ambiguous&&<span>모호한 표현 · {m.ambiguous} · {m.anchor||m.context||'추가 단서 없음'}</span>}
                  {m.against&&<span>제외 표현 · {m.against}</span>}
                  {m.feedback&&<span>{feedbackReason(m.feedback)}</span>}
                  {m.learned&&<span>{m.learned==='follow'?'추적':'제외'} 사례와 유사</span>}
                  {m.topic&&<span>유사도 {m.similarity?.toFixed(2)} · {m.topic}</span>}
                  {r.model==='keyword-only'?<span>키워드로만 선별</span>:<span>논조 · {m.tone}</span>}
                </div>
                {r.decisions.map((d,i)=><p key={i}>{date(d.at)} KST · {d.reviewer} · {choices[d.choice]} {d.reason}</p>)}
                <div className="fm-tools pm-reason">
                  <input aria-label="판정 사유" className="pm-reason-field" disabled={busy||r.decisions.length>=20} maxLength={300} placeholder="판정할 때 남길 메모 (선택)" />
                  {!local&&<>{action('follow')}{action('mute')}</>}
                </div>
              </div>
            </details>
          </article>;
        })}
        {limit<visible.length && <button onClick={()=>setLimit(limit+12)}>기사 더 보기</button>}
        {!demo&&<div className="pm-review-foot">
          <button disabled={!rows.length} onClick={()=>saveReport({...watch,rows})}>판정 기록 CSV</button>
          {!local&&<p className="fm-dim">자동 제외한 기사 중 최대 5건을 표본으로 남깁니다. 제외 탭에서 누락을 확인하세요.</p>}
        </div>}
        <details className="pm-notes"><summary>선별 기준과 판정 방법</summary>
          <p>검색어 일치와 간접 후보는 검토 대기를 나눈 목록입니다. 간접 후보는 다른 도시나 기관에 관한 보도일 수도 있습니다.</p>
          {watch.criteria.context?.length ? <p>기관명이나 검색어가 나오면 우선 검토합니다. 지명·정책 단서만 나온 기사는 확인 필요로 분류하며 유사 판정에 따라 관련 후보로 올릴 수 있습니다. 단서 없이 주제만 비슷한 기사는 추적 사례와 일치할 때만 표시합니다. 유사도는 정렬에 활용하며 논조는 참고용입니다.</p> :
          <p>검색어에 맞거나 주제 유사도가 0.56 이상이면 관련 후보, 0.39 이상이면 확인 필요로 표시합니다. 수치는 확률이 아닙니다. 제외 표현과 긴급 신호가 겹친 관련 후보는 한 번 더 검토합니다. 논조는 참고용 추정입니다.</p>}
          {!!watch.criteria.releasePhrases?.length&&<p>보도자료 유사도가 {releaseThreshold} 이상이고 검색어나 식별 단서도 있는 기사를 함께 검토합니다. 수치만으로 보도자료가 인용됐다고 판단할 수 없습니다.</p>}
          {!local && <p>유사 보도 추적은 해당 기사를 선정하고 유사 보도 줄이기는 제외합니다. 다음 수집부터 이 프로필의 추적·줄이기 사례 최대 20건과 일반 판정 최대 40건을 참고합니다. 판정 취소로 되돌릴 수 있습니다.</p>}
          <p>선정은 내부 판단입니다. 발행 시각과 매체, 요약, 이용 권한을 검수실에서 별도로 확인해야 보고서에 포함됩니다.</p>
        </details>
        {!local&&<PressLearning watch={watch} local={local}/>}
      </section>
    </>}
  </>;
}

function Panel({open,domestic,demo=false,guided=false}:{open:(draft:Draft)=>void;domestic:boolean;demo?:boolean;guided?:boolean}) {
  const sample=domestic?presets[0]:overseas;
  const feed=domestic?'kr':'rss';
  const visibleLabels=(Object.keys(labels) as (keyof typeof labels)[]).filter(k=>domestic||k!=='context');
  const [portal,setPortal]=useState<Portal>();
  const [working,setWorking]=useState(false);
  const [error,setError]=useState('');
  const [edit,setEdit]=useState(false);
  const [editing,setEditing]=useState<{id:string;version:number;name:string}>();
  const [withSnippet,setWithSnippet]=useState(false);
  const [form,setForm]=useState(()=>fields(sample));
  const [source,setSource]=useState('news');
  const [auto,setAuto]=useState(false);
  const [file,setFile]=useState<File>();
  const [local,setLocal]=useState<Watch|undefined>(()=>{
    if(!demo) return;
    const rows=preview.rows as Screened[];
    const matched=rows.filter(r=>r.match.kind!=='exclude').length;
    return {id:'preview',input:'kr',auto:false,revision:1,criteria:preview.criteria,rows,
      scan:{at:rows[0].at,model:preview.model,input:rows.length,matched,excluded:rows.length-matched,partial:false,feeds:[]}};
  });
  const [partial,setPartial]=useState(false);
  const sequence=useRef(0);
  const pendingBrief=useRef(false);
  const mayChange=()=>!pendingBrief.current||window.confirm('저장하지 않은 보고서 변경 사항을 버릴까요?');
  const watch=local||portal?.watch;
  const viewer=portal?.access==='viewer';
  async function reload(id='',command?:Command) {
    const n=++sequence.current;
    setWorking(true);setError('');
    try {
      const result=await request<Portal>(domestic,id,command);
      if(n!==sequence.current) return;
      setPortal(result);
      if(!command&&editing&&(result.watch?.id!==editing.id||result.watch.revision!==editing.version)){
        setEditing(undefined);setEdit(!result.watch);
        setError('프로필이 변경됐습니다. 최신 기준을 확인한 후 다시 수정하세요.');
      }
      if(!portal){setEdit(!result.watch);setSource(result.rss && result.access!=='viewer'?feed:'file');}
      if(command?.action==='create'||command?.action==='criteria') {setEditing(undefined);setEdit(false);}
      if(command?.action==='remove') setEdit(!result.watch);
    } catch(err){if(n===sequence.current) setError((err as Error).message);}
    finally {if(n===sequence.current) setWorking(false);}
  }
  useEffect(()=>{if(!demo)void reload();return ()=>{sequence.current++;};},[]);
  useEffect(()=>{
    if(!watch || (!watch.running && !watch.auto) || error || working || edit) return;
    const timer=setTimeout(()=>void reload(watch.id),watch.running?2200:60000);
    return ()=>clearTimeout(timer);
  },[watch,working,error,edit]);
  async function submit() {
    setError('');
    try {
      const criteria=parseForm(form,domestic);
      if(editing){
        await reload(editing.id,{action:'criteria',id:editing.id,version:editing.version,criteria:{...criteria,name:editing.name}});
        return;
      }
      if(source!=='file'){await reload('',{action:'create',criteria,input:source,auto});return;}
      if(!file||file.size>5000000) throw Error('5MB 이내의 뉴스 JSON을 선택하세요.');
      setWorking(true);
      const batch=readBatch([JSON.parse((await file.text()).replace(/^\uFEFF/,''))]);
      if(batch.demo) throw Error('가상 예시는 성능 비교에서 확인하세요.');
      if(!batch.entries.length||batch.entries.length>100) throw Error('파일당 1~100건을 선택하세요.');
      const entries=domestic?batch.entries.filter(e=>isKorea(e.article.sourceCountry)):batch.entries;
      if(!entries.length) throw Error('매체 소재국(sourceCountry)이 KR인 국내 기사가 없습니다. 매체 소재국을 확인해 주세요.');
      const titles=entries.filter(e=>semanticInput(e.article)).map(e=>withSnippet?articleText(e.article):e.article.title);
      const {matches,model,at}=titles.length?await request<{matches:Match[];model:string;at:string}>(domestic,'',{action:'screen',criteria,titles}):
        {matches:[],model:'keyword-only',at:new Date().toISOString()};
      if(matches.length!==titles.length) throw Error('응답 건수가 다릅니다. 다시 시도해 주세요.');
      let cursor=0;
      const rows=entries.map(({article:original})=>{
        const article={...original,snippet:''};
        if(!semanticInput(article))return scoreRows(criteria,[article],new Map(),'keyword-only',[],at)[0];
        return {article,decisions:[],match:matches[cursor++],at,model,rule:domestic?domesticVersion:screeningVersion};
      });
      const matched=rows.filter(r=>r.match.kind!=='exclude').length;
      const incomplete=batch.partial||entries.length!==batch.entries.length;
      setPartial(incomplete);
      setLocal({id:'file-'+at,input:domestic?'kr-news':'news',criteria,rows,auto:false,revision:1,
        scan:{input:rows.length,matched,excluded:rows.length-matched,feeds:[],at,model,partial:incomplete}});
      setEdit(false);setFile(undefined);setWithSnippet(false);
    } catch(err){setError(err instanceof SyntaxError?'JSON 파일 형식을 확인하세요.':(err as Error).message);}
    finally {setWorking(false);}
  }
  function decide(command:Command) {
    if(!watch)return;
    if(!local){void reload(watch.id,{...command,id:watch.id});return;}
    const decision={at:new Date().toISOString(),choice:command.choice as Choice,reviewer:String(command.reviewer),reason:String(command.reason)};
    setLocal({...local,rows:local.rows.map(r=>r.article.url===command.url?{...r,decisions:[...r.decisions,decision]}:r)});
  }
  function openDesk(selected:Screened[],edition:Edition,day:string,reviewer?:string){
    if(!watch) return;
    const batch=readBatch([{demo,items:selected.map(r=>r.article),partial:local?partial:!!(watch.trimmed||watch.scan?.partial||watch.error)}]);
    batch.entries.forEach((entry,i)=>{entry.review.urgent=lastChoice(selected[i])==='priority';});
    open({batch,title:watch.criteria.name,edition,day,reviewer});
  }
  function start(c:Criteria,current?:Watch) {
    if(!mayChange())return;
    setEditing(current?{id:current.id,version:current.revision,name:c.name}:undefined);
    setFile(undefined);setWithSnippet(false);
    setForm(fields(c));setSource(viewer?'file':current?.input||(portal?.rss?feed:'file'));setAuto(current?.auto??false);setEdit(true);setError('');
  }
  useEffect(()=>{
    if(!local||demo)return;
    function beforeUnload(event:BeforeUnloadEvent){event.preventDefault();event.returnValue=true;}
    window.addEventListener('beforeunload',beforeUnload);
    return ()=>window.removeEventListener('beforeunload',beforeUnload);
  },[local]);
  if(demo&&local) return <Results watch={local} local demo guided={guided} busy={false} decide={decide} openDesk={openDesk}/>;
  return <>
    {error && <div role="alert" className="fm-warn">{error} <button onClick={()=>{
      if(!editing||window.confirm('저장된 기준이 변경된 경우 작성 중인 내용을 버리고 최신 기준을 불러올까요?'))void reload(portal?.watch?.id);
    }}>다시 불러오기</button></div>}
    {!portal && working && <p role="status">프로필을 불러오고 있습니다.</p>}
    {portal && <>
      {viewer&&!local&&<p className="fm-dim">조회 전용 계정입니다. 저장된 자료를 열람하거나 파일을 이 탭에서 분석할 수 있습니다.</p>}
      {portal.access==='editor'&&!local&&<p className="fm-dim">편집 계정입니다. 일정 설정과 승인, 게시, 전송은 관리자가 처리합니다.</p>}
      {(edit||!watch)&&<div className="work-actions"><DeskLink domestic={domestic}/></div>}
      {edit && <form className="pm-panel" onSubmit={e=>{e.preventDefault();void submit();}}>
        <fieldset disabled={working}>
          <div className="fm-head"><h2>{editing?'선별 기준 수정':'선별 기준 설정'}</h2>
            <div className="fm-tools">
              {(domestic?presets:[sample]).map(c=><button key={c.name} type="button" onClick={()=>setForm(fields({...c,name:editing?.name??c.name}))}>{c.name.split(' ')[0]} 예시</button>)}
              <button type="button" onClick={()=>setForm(fields({name:editing?.name??'',keywords:[],topics:[],exclusions:[],alerts:[]}))}>모두 지우기</button>
              {!!portal.watch&&<button type="button" onClick={()=>{setEditing(undefined);setEdit(false);setError('');}}>취소</button>}
            </div>
          </div>
          <div className="pm-form">
            <label>프로필 이름<input required disabled={!!editing} maxLength={80} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label>
            <label>자료 출처<select disabled={!!editing} value={source} onChange={e=>{setFile(undefined);setWithSnippet(false);setSource(e.target.value);}}>
              {!viewer&&portal.rss&&<option value={feed}>{domestic?'국내 웹 기사 '+domesticPublishers.length+'개 매체':'해외 RSS 15개'} · 내부 시험</option>}
              <option value="file">뉴스 JSON · 한 번 분석</option>
              {!viewer&&<option value={domestic?'kr-news':'news'}>{domestic?'국내 ':''}기사 DB · 최근 24시간 최대 200건</option>}
            </select></label>
            {visibleLabels.filter(k=>['keywords','topics','context'].includes(k)).map(k=><label key={k}>{labels[k]} {k==='topics'||k==='releasePhrases'?'· 한 줄에 한 문장':'· 쉼표로 구분'}
              <textarea rows={k==='topics'||k==='releasePhrases'?4:2} value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})}/>
            </label>)}
          </div>
          <details className="pm-options" open={!!editing}>
            <summary>보도자료, 동명이인, 제외·주의 표현 설정</summary>
            <div className="pm-form">
              {visibleLabels.filter(k=>!['keywords','topics','context'].includes(k)).map(k=><label key={k}>
                {labels[k]} {k==='releasePhrases'?'· 한 줄에 한 문장':'· 쉼표로 구분'}
                <textarea rows={k==='releasePhrases'?4:2} value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})}/>
              </label>)}
            </div>
          {domestic&&<p className="fm-dim">지역·정책 단서를 넣으면 기관명이나 해당 단서가 포함된 기사를 우선 확인합니다. 단서를 비워 두면 주제만 유사한 기사도 검토합니다.</p>}
          <p className="fm-dim">공개된 보도자료의 핵심 문구를 최대 12개, 문장당 300자 이내로 입력할 수 있습니다. 유사도가 {releaseThreshold} 이상이고 검색어나 단서도 확인되면 검토 대상에 추가합니다. 제외 기준은 유지됩니다.</p>
          <p className="fm-dim">모호한 표현 안에 포함된 검색어는 단독으로 인정하지 않습니다. 다른 단서가 있으면 검토할 수 있습니다.</p>
          </details>
          {source==='file'?<>
            <label>뉴스 API 응답 또는 검수 사본 · 최대 100건<input type="file" required accept=".json,application/json" onChange={e=>{setWithSnippet(false);setFile(e.target.files?.[0]);}}/></label>
            <label className="fm-check"><input type="checkbox" disabled={!file} checked={withSnippet} onChange={e=>setWithSnippet(e.target.checked)}/>제공된 요약(snippet)의 이용 권한을 확인했고 자체 서버에서 제목과 함께 분석합니다.</label>
            <p className="fm-dim">{domestic&&'매체 소재국이 한국인 기사만 분석합니다. '}분석을 누르면 선별 기준과 {withSnippet?'제목 및 요약(합산 1,000자 이내)':'제목'}을 자체 서버로 보냅니다. 파일과 판정은 서버에 저장하지 않습니다. 이전 검수와 승인 상태는 가져오지 않습니다.</p>
          </>:<>
            {!editing&&<label className="fm-check"><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/>15분 간격으로 자동 선별</label>}
            <p className="fm-dim">{source===feed?domestic?'최근 72시간 중 피드별 제목 50건을 기본으로 비교합니다. 직전 수집의 마지막 기사와 발행 시각이 같거나 이후인 기사가 몰리면 매체별 최대 300건까지 확인합니다. 150건을 넘긴 추가분은 한 번에 전체 600건까지 처리합니다.':'최근 72시간 동안 피드별 최대 30건의 제목을 비교합니다.':'DB 연결이 필요합니다. 접근 권한 내 제목과 제공되는 발췌문을 비교합니다.'} 프로필별 제목·링크·메타데이터와 판정은 최대 7일, 200건까지 보관합니다. 프로필 설정은 삭제할 때까지 유지합니다.</p>
            {editing&&<p>저장하면 자동으로 재선별합니다. 다시 조회되는 기사는 새 조건을 적용합니다. 담당자 판정과 최초 선별 기록은 유지됩니다. 수집 중이거나 직전 요청 후 30초 이내에는 저장할 수 없습니다.</p>}
          </>}
          <button type="submit" className="fm-primary">{working?'처리 중':editing?'저장 및 재선별':source==='file'?withSnippet?'제목과 요약 분석':'파일 제목 분석':'프로필 등록 및 첫 조회'}</button>
        </fieldset>
      </form>}
      {watch&&!edit&&<>
        <div className="pm-current">
          <div className="pm-switch">
            {local?<><b>{watch.criteria.name} · 파일 분석</b>
              <button onClick={()=>{
              if(!window.confirm('파일 판정은 이 탭에서만 유지됩니다. 분석을 종료할까요?'))return;
              setLocal(undefined);setEdit(!portal.watch);setError('');
            }}>파일 분석 종료</button></>:<>
              <label><select aria-label="모니터링 프로필" disabled={working} value={watch.id} onChange={e=>{if(mayChange())void reload(e.target.value);}}>
                {portal.list.map(p=><option key={p.id} value={p.id}>{p.name} · {p.auto?'15분 자동':'수동'}</option>)}
              </select></label>
              <button className="fm-primary" disabled={viewer||working||watch.running} onClick={()=>void reload(watch.id,{action:'run',id:watch.id})}>지금 선별</button>
              <button disabled={working} onClick={()=>start(sample)}>{viewer?'파일 분석':'새 프로필'}</button>
            </>}
          </div>
          <details className="pm-config" key={watch.id}>
            <summary>{local?'선별 기준':'프로필 관리'}</summary>
            {!local&&!viewer&&<div className="fm-tools">
          <button disabled={working||watch.running} onClick={()=>start(watch.criteria,watch)}>선별 기준 수정</button>
          <button disabled={working} onClick={()=>start({...watch.criteria,name:watch.criteria.name+' 복사'})}>조건 복사</button>
              <button disabled={working} onClick={()=>{
                if(pendingBrief.current){window.alert('먼저 보고서 편집을 마쳐 주세요.');return;}
                void reload(watch.id,{action:'auto',id:watch.id,auto:!watch.auto});
              }}>{watch.auto?'자동 선별 중지':'15분 자동 선별 시작'}</button>
              <button disabled={working} onClick={()=>void reload(watch.id)}>새로고침</button>
            </div>}
            {!local&&<p>{watch.input==='kr'?'국내 웹 기사 · 내부 시험':watch.input==='rss'?'해외 RSS · 내부 시험':'기사 DB · 최근 24시간'}</p>}
            {visibleLabels.map(k=><p key={k}><b>{labels[k]}</b>　{watch.criteria[k]?.join(' / ')||'없음'}</p>)}
            {!local&&portal.access==='manager'&&<PressHistory/>}
            {!local&&<><p>프로필별 최대 7일, 200건 보관 · 같은 접근 토큰을 쓰는 담당자끼리 공유합니다.</p>
              <button disabled={viewer||portal.access==='editor'||working||watch.running} onClick={()=>{
                if(window.confirm('이 프로필과 판정 기록, 위험 검수 기록과 전용 검색 조건, 보고서, 전송 예약 및 연결된 정책·홍보 분석을 모두 삭제할까요?'))void reload('',{action:'remove',id:watch.id});
              }}>프로필 삭제</button></>}
          </details>
        </div>
        <Results access={portal.access} paused={!!error} trends={portal.trends} pendingBrief={pendingBrief} key={watch.id} watch={watch} local={!!local} busy={working||(!local&&viewer)} decide={decide} openDesk={openDesk}/>
      </>}
    </>}
  </>;
}

export function PressWorkspace({domestic,trial=false}:{domestic:boolean;trial?:boolean}) {
  const {isReady,hasToken}=useCustomerAccess();
  const [draft,setDraft]=useState<Draft>();
  const [session,setSession]=useState(0);
  const notes=useRef(new Map<string,string>());
  const guest=trial||!hasToken;
  function open(d:Draft){setDraft(d);window.scrollTo(0,0);}
  function back(){setDraft(undefined);window.scrollTo(0,0);}
  function reset(){
    notes.current.clear();
    setSession(n=>n+1);
    back();
  }
  useEffect(()=>{if(isReady&&!hasToken&&draft&&!draft.batch.demo)setDraft(undefined);},[hasToken,isReady,draft]);
  return <div lang="ko">
    <div className={isReady&&guest&&!domestic?undefined:"fm pm"} hidden={!!draft}>
      {(domestic||!guest)&&<WorkTitle section={domestic?'국내 기사':'해외 기사'}>{trial?'보고서 체험':domestic?'국내 기사 선별':'해외 기사 선별'} {(isReady||trial)&&guest&&<small>군포시 · 가상 예시</small>}</WorkTitle>}
      {!isReady&&!trial?<p role="status">권한을 확인하고 있습니다.</p>:!guest?
        <Panel key="auth" domestic={domestic} open={open}/>:
        domestic?<Panel key={'guest'+session} domestic demo guided={trial} open={open}/>:
        <ForeignDesk domestic={false} mode="guest"/>}
    </div>
    {draft?.batch.demo&&draft.reviewer!==undefined&&domestic?
      <PressTrial {...draft} reviewer={draft.reviewer} notes={notes.current} back={back} reset={reset}
        detailed={batch=>open({...draft,batch,reviewer:undefined})}/>:
    draft&&(draft.batch.demo||!guest)&&<>
      <div className="fm"><button onClick={()=>{
        if(window.confirm('검수실의 수정 내용은 사본으로 저장해야 유지됩니다. 선별 목록으로 돌아갈까요?'))back();
      }}>← 선별 목록으로</button></div>
      <ForeignDesk mode="offline" domestic={domestic} initialEdition={draft.edition} initialIssueDate={draft.day} initialBatch={draft.batch} initialTitle={draft.title}/>
    </>}
  </div>;
}
