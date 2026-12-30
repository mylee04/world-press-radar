'use client';

import { useEffect, useRef, useState } from 'react';
import { domesticPublishers, publisherFor, regions } from '@/lib/domestic-publishers';
import type { Board } from '@/lib/press-briefing';
import { PressBriefings } from './press-briefings';
import { PressLearning } from './press-learning';
import { PressAlerts } from './press-alerts';
import { PressTrends } from './press-trends';
import type { trendView } from '@/lib/press-trends';
import { PressInsights } from './press-insights';
import { MonitorScope } from './monitor-scope';
import { domesticPresets, isDomesticInput } from '@/lib/domestic-profile';
import { editions, editionWindow, type Edition } from '@/lib/domestic-desk';
import preview from '@/data/domestic-preview.json';
import benchmark from '@/data/foreign-seoul-benchmark.json';
import { isKorea, kst, languageNames, readBatch, terms, today, type Batch } from '@/lib/foreign-monitor';
import {
  feedbackReason, scoreRows, semanticInput, choices, domesticVersion, evidenceCsv, lastChoice, parseCriteria, screeningVersion, selectedRow,
  type Choice, type Criteria, type Match, type Screened, type Watch,
} from '@/lib/press-match';
import { useCustomerAccess } from './customer-access-provider';
import { ForeignDesk } from './foreign-desk';
import { PressEvaluation } from './press-evaluation';

type Portal = {trends?:ReturnType<typeof trendView>[];rss:boolean; list:{id:string;name:string;auto:boolean}[];watch:Watch|null};
type Form = Record<keyof Criteria,string>;
type Draft = {batch:Batch; title:string; edition:Edition; day:string};
type Command = Record<string,unknown>;
const labels = {keywords:'기관명·검색어',context:'지역·정책 단서',topics:'관심 주제',exclusions:'제외 표현',alerts:'주의 표현'};
const categories = {candidate:'관련 후보',review:'확인 필요',exclude:'제외'};
const queues = ['검토 대기','검색어 일치','간접 후보','주의','부정 추정','선정','제외','전체'] as const;
const overseas = {...benchmark.profile,name:'서울시 외신'};
const date = (at:string)=>kst(Date.parse(at));
function fields(c:Criteria):Form {
  return {name:c.name,context:c.context?.join(', ')||'',keywords:c.keywords.join(', '),topics:c.topics.join('\n'),
    exclusions:c.exclusions.join(', '),alerts:c.alerts.join(', ')};
}
function parseForm(v:Form,domestic:boolean) {
  return parseCriteria({name:v.name,...(domestic?{context:terms(v.context)}:{}),keywords:terms(v.keywords),topics:v.topics.split('\n').map(t=>t.trim()).filter(Boolean),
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

function Results({watch,local,busy,decide,openDesk,demo=false,pendingBrief,trends}:{
  trends?:Portal['trends'];
  pendingBrief?:{current:boolean};
  watch:Watch;local:boolean;busy:boolean;decide:(command:Command)=>void;demo?:boolean;openDesk:(rows:Screened[],edition:Edition,day:string)=>void;
}) {
  const [queue,setQueue]=useState<typeof queues[number]>('검토 대기');
  const [reviewer,setReviewer]=useState('');
  const [limit,setLimit]=useState(12);
  const scan=watch.scan;
  const domestic=isDomesticInput(watch.input);
  const [region,setRegion]=useState('');
  const outletRegion=(r:Screened)=>publisherFor(r.article.source)?.region||'미분류';
  const activeRegions=[...regions,'미분류'].filter(place=>watch.rows.some(r=>outletRegion(r)===place));
  const scoped=domestic&&region?watch.rows.filter(r=>outletRegion(r)===region):watch.rows;
  const [edition,setEdition]=useState<Edition>('전체');
  const [day,setDay]=useState(()=>{
    const times=watch.rows.filter(r=>r.match.kind!=='exclude').map(r=>Date.parse(r.article.publicationDatetime)).filter(Number.isFinite);
    return times.length?kst(Math.max(...times)+6*3600000).slice(0,10):today();
  });
  const inEdition=(ed:Edition)=>{
    if(!domestic||ed==='전체')return scoped;
    const period=editionWindow(ed,day);
    if(!period)return [];
    return scoped.filter(r=>{
      const at=Date.parse(r.article.publicationDatetime);
      return at>=period.start && at<period.end;
    });
  };
  const rows=inEdition(edition);
  const pending=rows.filter(isPending);
  const chosen=rows.filter(selectedRow);
  const alerts=rows.filter(r=>isAlert(r)&&!watch.riskSummary?.dismissed.includes(r.article.url));
  const reviewed=rows.filter(r=>lastChoice(r)!=='reset');
  const reviewedProposals=reviewed.filter(r=>r.match.kind!=='exclude');
  const reviewedExcluded=reviewed.filter(r=>r.match.kind==='exclude');
  const groups={
    '검토 대기':pending,'검색어 일치':pending.filter(r=>r.match.hit),
    '간접 후보':pending.filter(r=>!r.match.hit),'주의':alerts,'부정 추정':rows.filter(r=>(isPending(r)||selectedRow(r))&&r.match.tone==='부정 가능성'),'선정':chosen,
    '제외':rows.filter(r=>!isPending(r)&&!selectedRow(r)),'전체':rows
  };
  const visible=groups[queue].slice().sort((a,b)=>Number(isAlert(b))-Number(isAlert(a)) ||
    Number(!!b.match.hit)-Number(!!a.match.hit) ||
    Number(b.match.kind==='candidate')-Number(a.match.kind==='candidate') ||
    (b.match.similarity??-1)-(a.match.similarity??-1));
  const [needReviewer,setNeedReviewer]=useState(false);
  return <>
    {watch.running && <p role="status" className="fm-warn">새 기사를 읽고 관심 주제와 비교하고 있습니다. 완료되면 결과가 갱신됩니다.</p>}
    {watch.error && <p role="alert" className="fm-warn">{watch.lastAttempt && date(watch.lastAttempt)+' KST · '}{watch.error}</p>}
    {domestic && <PressBriefings pending={pendingBrief} watch={watch} demo={demo} local={local}
      send={q=>request<Board>(true,watch.id,{...q,action:'brief',id:watch.id})}/>}
    {scan && <>
      <div className="pm-summary">
        <div className="fm-line">
          <strong>{demo?'가상 기사':local?'파일 분석':'최근 성공'} · {date(scan.at)} KST</strong>
          <span>{scan.input}건 중 검토 대상 {scan.matched}건 · 자동 제외 {scan.excluded}건</span>
        </div>
        {domestic && scan.feeds.length>0 && <a className="pm-outlets" href="/monitor/sources/" target="_blank" rel="noopener noreferrer">국내 매체 대조 ↗</a>}
        {!!scan.feeds.length && <details><summary>{domestic?'국내 매체':'피드'} {scan.feeds.filter(f=>f.status==='ok').length}/{scan.feeds.length}개 수집</summary>
          <ul>{scan.feeds.map(f=><li key={f.source}>{domestic?publisherFor(f.source)?.region||'국내':f.country} · {f.source} ({f.status==='ok'?f.count+'건':f.status})</li>)}</ul>
        </details>}
      </div>
      {(watch.trimmed || scan.partial) && <p className="fm-warn">
        {scan.partial && '일부 자료만 분석했습니다. '}{watch.trimmed && '기한 또는 보관 한도를 넘긴 기사가 있습니다.'}
      </p>}
      {domestic && !demo && <div className="fm-line pm-region">
        <label>매체 취재권역
          <select value={region} onChange={e=>{setRegion(e.target.value);setQueue('검토 대기');setLimit(12);}}>
            <option value="">모든 권역</option>{activeRegions.map(r=><option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <span>보관 중인 기사에만 적용합니다. 전국 매체의 지역 보도는 모든 권역에서 확인하세요.</span>
      </div>}
      {!demo&&!local&&watch.riskSummary&&<p className="fm-line">
        <a href={'/monitor/risk/?profile='+encodeURIComponent(watch.id)}>위험 검수 대기 {watch.riskSummary.pending}건 보기</a>
        <small>이 프로필의 전체 보관 기사 기준</small>
      </p>}
      {domestic && <PressAlerts watch={watch} local={local} demo={demo}/>}
      {domestic && <PressTrends watch={watch} trends={local?undefined:trends} demo={demo}/>}
      {!domestic && alerts.length>0 && <div className="pm-alert-strip" role="status">
        <strong>주의 {alerts.length}건</strong> <span>주의 표현이 있거나 담당자가 긴급으로 지정한 보도가 있습니다.</span>
        <button onClick={()=>{setQueue('주의');setLimit(12);}}>주의 기사 보기</button>
      </div>}
      {domestic && <section className="pm-issues" aria-label="발행 시간별 검토 목록">
        <label>수동 검토일 (고정 시간 · KST)<input type="date" value={day} onChange={e=>{setDay(e.target.value);setLimit(12);}}/></label>
        {editions.map(ed=>{
          const set=inEdition(ed);
          return <button key={ed} aria-pressed={ed===edition} disabled={ed!=='전체'&&!editionWindow(ed,day)}
            onClick={()=>{setEdition(ed);setQueue('검토 대기');setLimit(12);}}>
            <b>{ed} · 대기 {set.filter(isPending).length}건</b>
            <span>{ed==='전체'?'보관 중인 모든 날짜':ed==='조간'?'전날 18시부터 당일 08시 전':'당일 08시부터 18시 전'}</span>
          </button>;
        })}
      </section>}
      {domestic && <PressInsights rows={rows.filter(r=>isPending(r)||selectedRow(r))} demo={demo}/>}
      <PressLearning watch={watch} local={local}/>
      <div className="pm-review">
        <div className="fm-head"><div><h2>{demo?'군포시 선별 체험':local?'파일 선별 결과':'검토 목록'}</h2>
          <p className="fm-dim">{demo?'가상 기사입니다. 검수자에 별칭을 넣고 관련 기사를 선정해 검수실로 보내세요.':local?'현재 탭에서만 유지됩니다. 사본이나 검수 기록을 저장해 두세요.':'자동 제외 중 최대 5건을 표본으로 남깁니다. 제외 탭에서 누락을 확인하세요.'}</p></div>
          <div className="fm-tools">
            {!demo&&<button disabled={!rows.length} onClick={()=>saveReport({...watch,rows})}>내부 판정 기록 CSV</button>}
            <button disabled={!chosen.length||busy} className="fm-primary" onClick={()=>openDesk(chosen,edition,day)}>선정 {chosen.length}건 검수실로</button>
          </div>
        </div>
        <div className="fm-head">
          <div className="fm-tools">{queues.map(k=><button key={k} aria-pressed={queue===k}
            onClick={()=>{setQueue(k);setLimit(12);}}>{k} {groups[k].length}</button>)}</div>
          <label className="pm-by">검수자<input placeholder="이름 또는 업무 ID" maxLength={50} value={reviewer} onChange={e=>{setReviewer(e.target.value);setNeedReviewer(false);}}/></label>
        </div>
        {needReviewer&&<p role="alert" className="fm-warn">판정을 남기려면 검수자 이름 또는 업무 ID를 입력하세요.</p>}
        {!!reviewed.length&&<div className="pm-checkpoint">
          <b>검수 결과</b>
          <span>추천 검수 {reviewedProposals.length}건 중 선정 {reviewedProposals.filter(selectedRow).length}건</span>
          <span>자동 제외 검수 {reviewedExcluded.length}건 중 복원 {reviewedExcluded.filter(selectedRow).length}건</span>
        </div>}
        <details className="pm-notes"><summary>판정 기준과 피드백 사용법</summary>
          <p>검색어 일치와 간접 후보는 검토 대기를 나눈 목록입니다. 간접 후보는 다른 도시나 기관에 관한 보도일 수도 있습니다.</p>
          {watch.criteria.context?.length ? <p>기관명이나 검색어가 나오면 우선 검토합니다. 지명·정책 단서만 나온 기사는 확인 필요로 분류하며 유사 판정에 따라 관련 후보로 올릴 수 있습니다. 단서 없이 주제만 비슷한 기사는 추적 사례와 일치할 때만 표시합니다. 유사도는 정렬에 활용하며 논조는 참고용입니다.</p> :
          <p>검색어에 맞거나 주제 유사도가 0.56 이상이면 관련 후보, 0.39 이상이면 확인 필요로 표시합니다. 수치는 확률이 아닙니다. 제외 표현과 긴급 신호가 겹친 관련 후보는 한 번 더 검토합니다. 논조는 참고용 추정입니다.</p>}
          {!local && <p>유사 보도 추적은 해당 기사를 선정하고 유사 보도 줄이기는 제외합니다. 다음 수집부터 이 프로필의 추적·줄이기 사례 최대 20건과 일반 판정 최대 40건을 참고합니다. 판정 취소로 되돌릴 수 있습니다.</p>}
          <p>선정은 내부 판단입니다. 발행 시각과 매체, 요약, 이용 권한을 검수실에서 별도로 확인해야 보고서에 포함됩니다.</p>
        </details>
        {!visible.length && <p className="pm-empty">이 분류에 해당하는 기사가 없습니다.</p>}
        {visible.slice(0,limit).map(r=>{
          const {article:a,match:m}=r;
          const last=lastChoice(r);
          const actions:Choice[]=local?['include','priority','exclude','reset']:['include','priority','exclude','follow','mute','reset'];
          return <article className="pm-row" key={a.url+'-'+r.decisions.length}>
            <div className="fm-line"><b>{last==='reset'?categories[m.kind]:choices[last]}</b>
              {isAlert(r)&&<strong className="pm-alert">주의 {m.urgent}</strong>}
              <span>{domestic?publisherFor(a.source)?.region||'국내':a.sourceCountry||'소재국 미확인'} · {a.source} · {languageNames[a.language]||a.language||'언어 미확인'}</span>
              <span>{a.publicationDatetime ? date(a.publicationDatetime)+' KST':'발행 시각 미확인'}</span>
            </div>
            <h3>{demo?<bdi>{a.title}</bdi>:<a href={a.url} target="_blank" rel="noopener noreferrer"><bdi>{a.title}</bdi> ↗</a>}</h3>
            <div className="pm-reasons">
              {m.hit?<span>검색어 · {m.hit}</span>:m.kind!=='exclude'&&<span>간접 후보 · 대상 확인 필요</span>}
              {m.context&&<span>지역·정책 · {m.context}</span>}
              {m.against&&<span>제외 표현 · {m.against}</span>}
              {m.feedback&&<span>{feedbackReason(m.feedback)}</span>}
              {m.learned&&<span>{m.learned==='follow'?'추적':'제외'} 사례와 유사</span>}
              {m.topic&&<span>유사도 {m.similarity?.toFixed(2)} · {m.topic}</span>}
              {r.model==='keyword-only'?<span>키워드로만 선별</span>:<span>논조 · {m.tone}</span>}
            </div>
            {!!r.decisions.length&&<details><summary>판정 이력 {r.decisions.length}건</summary>
              {r.decisions.map((d,i)=><p key={i}>{date(d.at)} KST · {d.reviewer} · {choices[d.choice]} {d.reason}</p>)}
            </details>}
            <fieldset className="pm-act" disabled={busy||r.decisions.length>=20}>
              <input aria-label="판정 사유" maxLength={300} placeholder="판정 사유 (선택)" />
              {actions.filter(c=>c!==last).map(c=><button key={c} onClick={event=>{
                if(!reviewer.trim()){setNeedReviewer(true);document.querySelector<HTMLInputElement>('.pm-by input')?.focus();return;}
                const reason=event.currentTarget.parentElement?.querySelector('input')?.value||'';
                decide({action:'decision',url:a.url,at:r.at,version:r.decisions.length,choice:c,reviewer,reason});
              }}>{choices[c]}</button>)}
            </fieldset>
          </article>;
        })}
        {limit<visible.length && <button onClick={()=>setLimit(limit+12)}>기사 더 보기</button>}
      </div>
    </>}
  </>;
}

function Panel({open,domestic,demo=false}:{open:(draft:Draft)=>void;domestic:boolean;demo?:boolean}) {
  const sample=domestic?domesticPresets[0]:overseas;
  const feed=domestic?'kr':'rss';
  const visibleLabels=(Object.keys(labels) as (keyof typeof labels)[]).filter(k=>domestic||k!=='context');
  const [portal,setPortal]=useState<Portal>();
  const [working,setWorking]=useState(false);
  const [error,setError]=useState('');
  const [edit,setEdit]=useState(false);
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
  async function reload(id='',command?:Command) {
    const n=++sequence.current;
    setWorking(true);setError('');
    try {
      const result=await request<Portal>(domestic,id,command);
      if(n!==sequence.current) return;
      setPortal(result);
      if(!portal){setEdit(!result.watch);setSource(result.rss?feed:'file');}
      if(command?.action==='create') setEdit(false);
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
      if(source!=='file'){await reload('',{action:'create',criteria,input:source,auto});return;}
      if(!file||file.size>5000000) throw Error('5MB 이내의 뉴스 JSON을 선택하세요.');
      setWorking(true);
      const batch=readBatch([JSON.parse((await file.text()).replace(/^\uFEFF/,''))]);
      if(batch.demo) throw Error('가상 예시는 성능 비교에서 확인하세요.');
      if(!batch.entries.length||batch.entries.length>100) throw Error('파일당 1~100건을 선택하세요.');
      const entries=domestic?batch.entries.filter(e=>isKorea(e.article.sourceCountry)):batch.entries;
      if(!entries.length) throw Error('매체 소재국(sourceCountry)이 KR인 국내 기사가 없습니다. 매체 소재국을 확인해 주세요.');
      const titles=entries.filter(e=>semanticInput(e.article)).map(e=>e.article.title);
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
      setEdit(false);setFile(undefined);
    } catch(err){setError(err instanceof SyntaxError?'JSON 파일 형식을 확인하세요.':(err as Error).message);}
    finally {setWorking(false);}
  }
  function decide(command:Command) {
    if(!watch)return;
    if(!local){void reload(watch.id,{...command,id:watch.id});return;}
    const decision={at:new Date().toISOString(),choice:command.choice as Choice,reviewer:String(command.reviewer),reason:String(command.reason)};
    setLocal({...local,rows:local.rows.map(r=>r.article.url===command.url?{...r,decisions:[...r.decisions,decision]}:r)});
  }
  function openDesk(selected:Screened[],edition:Edition,day:string){
    if(!watch) return;
    const batch=readBatch([{demo,items:selected.map(r=>r.article),partial:local?partial:!!(watch.trimmed||watch.scan?.partial||watch.error)}]);
    batch.entries.forEach((entry,i)=>{entry.review.urgent=lastChoice(selected[i])==='priority';});
    open({batch,title:watch.criteria.name,edition,day});
  }
  function start(c:Criteria) {
    if(!mayChange())return;
    setForm(fields(c));setSource(portal?.rss?feed:'file');setAuto(false);setEdit(true);setError('');
  }
  useEffect(()=>{
    if(!local||demo)return;
    function beforeUnload(event:BeforeUnloadEvent){event.preventDefault();event.returnValue=true;}
    window.addEventListener('beforeunload',beforeUnload);
    return ()=>window.removeEventListener('beforeunload',beforeUnload);
  },[local]);
  if(demo&&local) return <Results watch={local} local demo busy={false} decide={decide} openDesk={openDesk}/>;
  return <>
    {error && <div role="alert" className="fm-warn">{error} <button onClick={()=>void reload(portal?.watch?.id)}>다시 불러오기</button></div>}
    {!portal && working && <p role="status">프로필을 불러오고 있습니다.</p>}
    {portal && <>
      {!local && !edit && <div className="fm-head pm-switch">
        <label>모니터링 프로필<select disabled={working} value={watch?.id||''} onChange={e=>{if(mayChange())void reload(e.target.value);}}>
          {portal.list.map(p=><option key={p.id} value={p.id}>{p.name} {p.auto?'· 자동':''}</option>)}
        </select></label>
        <div className="fm-tools">
          <button disabled={working} onClick={()=>start(sample)}>새 프로필 / 파일 분석</button>
          {watch&&<button disabled={working} onClick={()=>start({...watch.criteria,name:watch.criteria.name+' 복사'})}>조건 복사</button>}
          <button disabled={working} onClick={()=>void reload(watch?.id)}>새로고침</button>
        </div>
      </div>}
      {edit && <form className="pm-panel" onSubmit={e=>{e.preventDefault();void submit();}}>
        <fieldset disabled={working}>
          <div className="fm-head"><h2>선별 기준 설정</h2>
            <div className="fm-tools">
              {domestic ? domesticPresets.map(c=><button key={c.name} type="button" onClick={()=>setForm(fields(c))}>{c.name.split(' ')[0]} 예시</button>) :
              <button type="button" onClick={()=>setForm(fields(sample))}>서울시 예시 적용</button>}
              <button type="button" onClick={()=>setForm({name:'',context:'',keywords:'',topics:'',exclusions:'',alerts:''})}>모두 지우기</button>
              {!!portal.watch&&<button type="button" onClick={()=>{setEdit(false);setError('');}}>취소</button>}
            </div>
          </div>
          <div className="pm-form">
            <label>프로필 이름<input required maxLength={80} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label>
            <label>자료 출처<select value={source} onChange={e=>setSource(e.target.value)}>
              {portal.rss&&<option value={feed}>{domestic?'국내 웹 기사 '+domesticPublishers.length+'개 매체':'해외 RSS 15개'} · 내부 시험</option>}
              <option value="file">뉴스 JSON · 한 번 분석</option>
              <option value={domestic?'kr-news':'news'}>{domestic?'국내 ':''}기사 DB · 최근 24시간 최대 200건</option>
            </select></label>
            {visibleLabels.map(k=><label key={k}>{labels[k]} {k==='topics'?'· 한 줄에 한 문장':'· 쉼표로 구분'}
              <textarea rows={k==='topics'?5:2} value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})}/>
            </label>)}
          </div>
          {domestic&&<p className="fm-dim">지역·정책 단서를 넣으면 기관명이나 해당 단서가 포함된 기사를 우선 확인합니다. 단서를 비워 두면 주제만 유사한 기사도 검토합니다.</p>}
          {source==='file'?<>
            <label>뉴스 API 응답 또는 검수 사본 · 최대 100건<input type="file" required accept=".json,application/json" onChange={e=>setFile(e.target.files?.[0])}/></label>
            <p className="fm-dim">{domestic&&'매체 소재국이 한국인 기사만 분석합니다. '}분석을 누르면 제목과 선별 기준만 자체 서버로 보냅니다. 파일과 판정은 서버에 저장하지 않습니다. 이전 검수와 승인 상태는 가져오지 않습니다.</p>
          </>:<>
            <label className="fm-check"><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/>15분 간격으로 자동 선별</label>
            <p className="fm-dim">{source===feed?'최근 72시간 동안 피드별 최대 30건의 제목을 비교합니다.':'DB 연결이 필요합니다. 접근 권한 내 제목과 제공되는 발췌문을 비교합니다.'} 프로필별 제목·링크·메타데이터와 판정은 최대 7일, 200건까지 보관합니다. 프로필 설정은 삭제할 때까지 유지합니다.</p>
          </>}
          <button type="submit" className="fm-primary">{working?'처리 중':source==='file'?'파일 제목 분석':'프로필 등록 및 첫 조회'}</button>
        </fieldset>
      </form>}
      {watch&&!edit&&<>
        <div className="pm-current">
          <div className="fm-head">
            <div><div className="fm-eyebrow">{local?'JSON · 일회 분석':watch.input==='kr'?'국내 웹 기사 · 내부 시험':watch.input==='rss'?'해외 RSS · 내부 시험':'기사 DB · 최근 24시간'}</div>
              <h2>{watch.criteria.name}</h2></div>
            {local?<button onClick={()=>{
              if(!window.confirm('파일 판정은 이 탭에서만 유지됩니다. 분석을 종료할까요?'))return;
              setLocal(undefined);setEdit(!portal.watch);setError('');
            }}>파일 분석 종료</button>:<div className="fm-tools">
              <button className="fm-primary" disabled={working||watch.running} onClick={()=>void reload(watch.id,{action:'run',id:watch.id})}>지금 선별</button>
              <button disabled={working} onClick={()=>{
                if(pendingBrief.current){window.alert('먼저 보고서 편집을 마쳐 주세요.');return;}
                void reload(watch.id,{action:'auto',id:watch.id,auto:!watch.auto});
              }}>{watch.auto?'자동 선별 중지':'15분 자동 선별 시작'}</button>
            </div>}
          </div>
          <details><summary>선별 기준 {local?'보기':watch.auto?'· 15분마다 실행 중':'· 수동 실행'}</summary>
            {visibleLabels.map(k=><p key={k}><b>{labels[k]}</b>　{watch.criteria[k]?.join(' / ')||'없음'}</p>)}
            {!local&&<><p>프로필별 최대 7일, 200건 보관 · 같은 접근 토큰을 쓰는 담당자끼리 공유합니다.</p>
              <button disabled={working} onClick={()=>{
                if(window.confirm('이 프로필과 판정 기록, 위험 검수 기록과 전용 검색 조건, 보고서, 전송 예약 및 연결된 정책·홍보 분석을 모두 삭제할까요?'))void reload('',{action:'remove',id:watch.id});
              }}>프로필 삭제</button></>}
          </details>
        </div>
        <Results trends={portal.trends} pendingBrief={pendingBrief} key={watch.id} watch={watch} local={!!local} busy={working} decide={decide} openDesk={openDesk}/>
      </>}
    </>}
  </>;
}

export function PressWorkspace({domestic}:{domestic:boolean}) {
  const {isReady,hasToken}=useCustomerAccess();
  const [evaluation,setEvaluation]=useState(false);
  const [draft,setDraft]=useState<Draft>();
  useEffect(()=>{if(isReady&&!hasToken&&draft&&!draft.batch.demo)setDraft(undefined);},[hasToken,isReady,draft]);
  return <div lang="ko">
    {!draft&&<MonitorScope domestic={domestic} match/>}
    <div className="fm pm" hidden={!!draft}>
      <div className="fm-head">
        <div><div className="fm-eyebrow">World Press Radar　/　Monitoring</div>
          <h1>기관별 기사 선별 <small>시범 운영</small></h1></div>
        <div className="fm-tools"><a href={domestic?'/monitor/':'/monitor/?scope=world'}>{domestic?'국내 언론 검수실':'외신 검수실'}</a>
          {hasToken&&!domestic&&<button aria-pressed={evaluation} onClick={()=>setEvaluation(!evaluation)}>{evaluation?'비교 닫기':'가상 기사 성능 비교'}</button>}
        </div>
      </div>
      {!isReady?<p role="status">권한을 확인하고 있습니다.</p>:hasToken?<Panel key="auth" domestic={domestic} open={d=>{setDraft(d);window.scrollTo(0,0);}}/>:
        <div className="pm-intro">
          <div><h2>{domestic?'국내 기사를 기관별로 선별하고 조간·석간으로 나눕니다':'기관명이 빠진 외신까지 찾아보세요'}</h2>
            <p>{domestic?'기관명과 지역·정책 단서를 비교합니다. 아래는 군포시 기준으로 미리 분석한 가상 기사입니다.':'여러 언어의 검색어와 관심 주제를 함께 비교합니다. 검수자가 관련 기사를 선정한 뒤 이용 권한을 확인하고 보고서를 만듭니다.'}</p>
          </div>
          <a href="/access/">로그인 후 시작하기</a>
        </div>}
      {isReady&&domestic&&!hasToken&&<Panel key="guest" domestic demo open={d=>{setDraft(d);window.scrollTo(0,0);}}/>}
      {isReady&&!domestic&&(!hasToken||evaluation)&&<PressEvaluation/>}
    </div>
    {draft&&(draft.batch.demo||hasToken)&&<>
      <div className="fm"><button onClick={()=>{
        if(window.confirm('검수실의 수정 내용은 사본으로 저장해야 유지됩니다. 선별 목록으로 돌아갈까요?')){setDraft(undefined);window.scrollTo(0,0);}
      }}>← 선별 목록으로</button></div>
      <ForeignDesk mode="offline" domestic={domestic} initialEdition={draft.edition} initialIssueDate={draft.day} initialBatch={draft.batch} initialTitle={draft.title}/>
    </>}
  </div>;
}
