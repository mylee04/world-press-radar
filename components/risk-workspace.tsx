'use client';

import { WorkTitle } from './work-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { kst } from '@/lib/foreign-monitor';
import { riskTopics } from '@/lib/press-risk-topics';
import { exampleWatches } from '@/lib/press-risk-example';
import { initialFilter, overdue, publishedKst, pending, riskCommand, riskCsv, riskGroups, riskLabels,
  type RiskBoard, type RiskHit, type Criteria, type Status } from '@/lib/press-risk';
import { useCustomerAccess } from './customer-access-provider';
import { RadarImport } from './radar-import';

type Command=Record<string,unknown>;
type Action=(q:Command)=>Promise<boolean>;
const priority={high:'높음',normal:'보통',low:'낮음'};

async function request(command:Command):Promise<RiskBoard>{
  const res=await fetch('/api/customer/press/?scope=risk',{method:'POST',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({...command,action:'risk'})});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data?.profiles)throw Error(res.status===401?'다시 로그인해 주세요.':data?.message||'검수 서버에 연결할 수 없습니다.');
  return data;
}
function download(items:RiskHit[],demo:boolean){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([riskCsv(items,demo)],{type:'text/csv;charset=utf-8'}));
  a.download=(demo?'가상-':'')+'위험검수-'+kst(Date.now()).slice(0,10)+'.csv';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function Overview({board,filter}:{board:RiskBoard;filter:Criteria}){
  const profiles=board.profiles.filter(p=>!filter.profile||filter.profile===p.id);
  const warnings=profiles.filter(p=>p.failed||p.stale||p.partial||!p.at||p.trimmed).length;
  const items=board.items.filter(h=>!filter.profile||filter.profile===h.profile);
  const reviewed=items.filter(h=>!pending(h)).length;
  const rejected=items.filter(h=>h.status==='false_positive').length;
  return <>
    <dl className="rk-summary">
      <div><dt>검수 대기</dt><dd>{items.filter(pending).length}건</dd></div>
      <div><dt>대기 중 우선순위 높음</dt><dd>{items.filter(h=>pending(h)&&h.priority==='high').length}건</dd></div>
      <div><dt>검토 기한 경과</dt><dd>{items.filter(h=>overdue(h,board.now)).length}건</dd></div>
      <div><dt>대응 필요</dt><dd>{items.filter(h=>h.status==='risk_confirmed').length}건</dd></div>
      <div><dt>검수 완료 중 대상 불일치</dt><dd>{reviewed?rejected+' / '+reviewed+'건':'판정 전'}</dd></div>
    </dl>
    <details className="rk-health">
      <summary>수집 점검 · {profiles.length}개 프로필 {warnings>0&&<span>확인 필요 {warnings}개</span>} · {kst(board.now)} KST 기준</summary>
      {profiles.map(p=><div key={p.id}>
        <strong>{p.name} · {p.auto?'자동':'수동'} {p.running&&'조회 중'}</strong>
        <p>최근 수집 {p.at?kst(Date.parse(p.at)):'기록 없음'} {p.total>0&&' · 피드 '+p.ok+'/'+p.total+'개 성공'} · {p.retained}건 보관</p>
        <p>24시간 조회 {p.runs?p.runs+'회 (전체 '+p.full+'회, 일부 '+p.partialRuns+'회, 실패 '+p.errors+'회)':'기록 없음'}</p>
        <b>{[p.failed&&'최근 조회 실패',p.stale&&'자동 수집 지연 또는 미확인',p.partial&&'일부 자료만 수집',p.trimmed&&'보관 기한 또는 건수 제한 적용'].filter(Boolean).join(' · ')}</b>
      </div>)}
      <p>최근 24시간에 기록된 조회를 최대 120회까지 집계합니다. 피드 응답 여부만으로 기사 누락률을 알 수 없습니다.</p>
    </details>
  </>;
}
function Review({hit,now,submit,cancel,reviewer,setReviewer}:{
  hit:RiskHit;now:number;submit:Action;cancel:()=>void;reviewer:string;setReviewer:(name:string)=>void;
}){
  const [status,setStatus]=useState<Status|''>('');
  const expires=kst(Date.parse(hit.at)+7*86400000);
  return <form className="rk-review" onSubmit={async e=>{
    e.preventDefault();
    const values=new FormData(e.currentTarget);
    const due=values.get('due');
    const {profile,url,title,publicationDatetime,at,decisionVersion}=hit;
    await submit({op:'review',profile,url,title,publicationDatetime,at,decisionVersion,version:hit.history.length,
      reviewer,status,reason:values.get('reason'),assignee:values.get('assignee'),due:due?Date.parse(due+':00+09:00'):null});
  }}>
    <label>검수자<input required maxLength={50} value={reviewer} onChange={e=>setReviewer(e.target.value)}/></label>
    <label>처리 방법<select required value={status} onChange={e=>setStatus(e.target.value as Status)}>
      <option value="">판정 선택</option>
      <option value="assigned">담당자 지정</option>
      <option value="false_positive">대상 불일치</option>
      <option value="no_risk">대상 일치 · 위험 없음</option>
      <option value="risk_confirmed">대응 필요</option>
      {hit.status!=='open'&&<option value="open">검수 재개</option>}
    </select></label>
    {status==='assigned'&&<>
      <label>담당자<input name="assignee" required maxLength={50}/></label>
      <label>검토 기한 (KST, 선택)<input type="datetime-local" name="due" min={kst(now+60000).replace(' ','T')} max={expires.replace(' ','T')}/></label>
    </>}
    <label className="rk-wide">판정 근거<input name="reason" maxLength={300} required placeholder="원문에서 확인한 내용이나 후속 조치를 짧게 기록하세요."/></label>
    <div className="fm-line rk-wide"><button className="fm-primary">검수 기록 저장</button><button type="button" onClick={cancel}>취소</button>
      <small>보관 기한 {expires} KST · 건수 제한에 따라 일찍 삭제될 수 있습니다.</small></div>
  </form>;
}
function Article({hit,now,demo,edit}:{hit:RiskHit;now:number;demo:boolean;edit:()=>void}){
  const last=hit.history.at(-1);
  return <div className="rk-article">
    <div className="fm-line">
      <span className={'rk-badge '+hit.priority}>우선순위 {priority[hit.priority]}</span>
      <strong>{riskTopics[hit.category]}</strong>{hit.material&&<span>중요 단서</span>}
      <span>{hit.name} · {hit.sourceCountry} · {hit.source} · {publishedKst(hit)}{hit.publicationDatetime&&' KST'}</span>
    </div>
    <h3>{demo?hit.title:<a href={hit.url} target="_blank" rel="noopener noreferrer">{hit.title} ↗</a>}</h3>
    <p>{hit.reasons.join(' / ')}</p>
    <div className="fm-line">
      <strong>{riskLabels[hit.status]}</strong>
      {hit.status==='assigned'&&<span>{last?.assignee} {last?.due&&' · '+kst(last.due)+' KST까지'}</span>}
      {overdue(hit,now)&&<b>기한 경과</b>}
      <button onClick={edit}>{hit.history.length?'검수 변경':'검수하기'}</button>
    </div>
    {last&&<details><summary>검수 기록 {hit.history.length}건</summary>
      {hit.history.map((a,i)=><p key={i}>{kst(a.at)} KST · {a.reviewer} · {riskLabels[a.status]} {a.assignee} {a.due&&kst(a.due)+'까지'} · {a.reason}</p>)}
      {last.decisionVersion!==hit.decisionVersion&&<p>기사 선별 판정이 변경되어 재검수가 필요합니다.</p>}
    </details>}
  </div>;
}

function Workspace({demo,toggle}:{demo:boolean;toggle?:()=>void}){
  const [sample]=useState(()=>demo?exampleWatches(Date.now()):[]);
  const [board,setBoard]=useState<RiskBoard>();
  const [filter,setFilter]=useState<Criteria>(initialFilter);
  const [editing,setEditing]=useState<RiskHit>();
  const [reviewer,setReviewer]=useState(demo?'예시 담당자':'');
  const [limit,setLimit]=useState(12);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const sequence=useRef(0);
  const requested=useRef(true);
  const groups=useMemo(()=>board?riskGroups(board,filter):[],[board,filter]);
  const count=groups.reduce((n,g)=>n+g.length,0);
  function change(patch:Partial<Criteria>){
    setFilter({...filter,...patch});setLimit(12);setNotice('');
  }
  async function update(q:Command={op:'open'}){
    const id=++sequence.current;
    setBusy(true);setError('');
    try{
      const value=demo?riskCommand(sample,q,Date.now()):await request(q);
      if(id!==sequence.current)return false;
      if(requested.current){
        const profile=new URLSearchParams(window.location.search).get('profile');
        if(profile&&value.profiles.some(p=>p.id===profile))setFilter({...initialFilter,profile});
        requested.current=false;
      }
      setFilter(f=>f.profile&&!value.profiles.some(p=>p.id===f.profile)?initialFilter:f);
      setBoard(value);
      if(q.op!=='open'){
        setEditing(undefined);
        setNotice(q.op==='review'?'검수 기록을 저장했습니다. 완료된 판정은 처리 상태에서 다시 볼 수 있습니다.':
          q.op==='saveFilter'?'검색 조건을 저장했습니다.':'검색 조건을 삭제했습니다.');
      }
      return true;
    }catch(e){
      if(id===sequence.current)setError((e as Error).message);
      return false;
    }finally{
      if(id===sequence.current)setBusy(false);
    }
  }
  useEffect(()=>{void update();return ()=>{sequence.current++;};},[]);
  useEffect(()=>{
    if(!board||editing||busy||error||demo)return;
    const timer=window.setTimeout(()=>void update(),60000);
    return ()=>window.clearTimeout(timer);
  },[board,editing,busy,error,demo]);

  return <div className="fm rk">
    <WorkTitle section="업무 도구">국내외 위험 보도 검수 {demo&&<small>가상 예시</small>}</WorkTitle>
    <div className="fm-head work-actions">
      <div className="fm-tools">
        {toggle?<button disabled={busy||!!editing} onClick={toggle}>{demo?'내 검수함으로':'예시 보기'}</button>:<a href="/access/">로그인 후 사용하기</a>}
        {!demo&&<button disabled={busy||!!editing} onClick={()=>void update()}>새로고침</button>}
      </div>
    </div>
    <p>{demo?'가상의 기관과 기사로 체험할 수 있어요. 변경 사항은 새로고침하면 사라집니다.':'기사와 검수 기록은 프로필별로 최대 7일, 200건까지 보관합니다. 검수 중에는 자동 갱신을 멈춥니다.'}</p>
    <p>제목 표현과 선별 단서를 바탕으로 한국어·영어 중심의 규칙으로 분류합니다. 중요 단서는 대상과 구체적인 피해·조치 표현이 제목에 함께 나온 경우입니다. 원문에서 사실관계를 확인하세요.</p>
    {busy&&!board&&<p role="status">검수함을 불러오는 중입니다.</p>}
    {error&&<p className="fm-warn" role="alert">{error} {board&&'마지막 조회 결과를 표시합니다.'}</p>}
    {board&&!board.profiles.length&&<p className="fm-warn">먼저 <a href="/monitor/match/">국내</a> 또는 <a href="/monitor/match/?scope=world">해외</a> 선별 프로필을 등록하세요.</p>}
    {board&&!!board.profiles.length&&<>
      <fieldset disabled={busy||!!editing}>
        <div className="fm-line rk-tabs">
          <button aria-pressed={!filter.profile} onClick={()=>change({profile:''})}>전체 프로필</button>
          {board.profiles.map(p=><button key={p.id} aria-pressed={p.id===filter.profile} onClick={()=>change({profile:p.id})}>{p.name}</button>)}
        </div>
        <Overview board={board} filter={filter}/>
        <div className="rk-filters">
          <label>처리 상태<select value={filter.status} onChange={e=>change({status:e.target.value as Criteria['status']})}>
            <option value="">전체 상태</option><option value="pending">검수 대기 전체</option><option value="overdue">기한 경과</option>
            {Object.entries(riskLabels).map(([key,v])=><option key={key} value={key}>{v}</option>)}
          </select></label>
          <label>위험 분류<select value={filter.category} onChange={e=>change({category:e.target.value as Criteria['category']})}>
            <option value="">전체 분류</option>
            {Object.entries(riskTopics).map(([key,v])=><option key={key} value={key}>{v}</option>)}
          </select></label>
          <label>검색<input type="search" placeholder="제목, 매체, 국가 코드, 담당자" maxLength={80} value={filter.keyword} onChange={e=>change({keyword:e.target.value})}/></label>
          <label className="fm-check"><input type="checkbox" checked={filter.material} onChange={e=>change({material:e.target.checked})}/>중요 단서만</label>
          <button onClick={()=>change(initialFilter)}>초기화</button>
        </div>
        <div className="fm-line rk-saved">
          <details><summary>현재 조건 저장</summary>
            <form className="fm-line" onSubmit={async e=>{
              e.preventDefault();
              const form=e.currentTarget;
              if(await update({...filter,op:'saveFilter',name:new FormData(form).get('name')}))form.reset();
            }}>
              <label><input name="name" required maxLength={32} aria-label="조건 이름" placeholder="조건 이름"/></label>
              <button>저장</button>
            </form>
          </details>
          {board.filters.map(({id,name,...criteria})=><span key={id}>
            <button onClick={()=>change(criteria)}>{name}</button>
            <button aria-label={name+' 조건 삭제'} onClick={()=>void update({op:'removeFilter',id})}>×</button>
          </span>)}
        </div>
      </fieldset>
      {notice&&<p role="status" className="rk-notice">{notice}</p>}
      {editing?<fieldset disabled={busy} className="rk-group">
        <h2>검수 기록</h2>
        <p>{editing.name} · {editing.source}</p>
        <h3>{demo?editing.title:<a target="_blank" href={editing.url} rel="noopener noreferrer">{editing.title} ↗</a>}</h3>
        <p>{editing.reasons.join(' / ')}</p>
        <p>검수는 기사 선정·보고서 승인과 별개입니다. 대상 불일치와 위험 없음은 해당 기사의 주의 알림을 끕니다. 담당자를 지정해도 메시지는 발송되지 않습니다.</p>
        <Review hit={editing} now={board.now} submit={update} cancel={()=>{setEditing(undefined);setError('');void update();}} reviewer={reviewer} setReviewer={setReviewer}/>
      </fieldset>:<>
        <div className="fm-line rk-results">
          <h2>기사 {count}건 · {groups.length}묶음</h2>
          <button disabled={!count||busy} onClick={()=>download(groups.flat(),demo)}>검색 결과 CSV</button>
        </div>
        <p>같은 프로필에서 주소가 같거나 제목이 유사한 기사를 묶습니다. 판정은 기사별로 기록합니다.</p>
        {!count&&<p className="fm-warn">현재 조건에 맞는 보관 기사가 없습니다. 수집 상태와 검색 조건을 확인하세요.</p>}
        <fieldset disabled={busy}>
          {groups.slice(0,limit).map(group=>{
            const item=(hit:RiskHit)=><Article key={hit.url} hit={hit} now={board.now} demo={demo}
              edit={()=>{setEditing(hit);setNotice('');setError('');}}/>;
            return <section className="rk-group" key={group[0].profile+group[0].url}>
              {item(group[0])}
              {group.length>1&&<details><summary>함께 묶인 기사 {group.length-1}건 더 보기</summary>{group.slice(1).map(item)}</details>}
            </section>;
          })}
          {groups.length>limit&&<button onClick={()=>setLimit(limit+12)}>다음 묶음 더 보기</button>}
        </fieldset>
      </>}
    </>}
  </div>;
}

export function RiskWorkspace(){
  const {isReady,hasToken}=useCustomerAccess();
  const [example,setExample]=useState(false);
  if(!isReady)return <p role="status">권한을 확인하고 있습니다.</p>;
  const demo=!hasToken||example;
  return <>
    <Workspace key={String(demo)} demo={demo} toggle={hasToken?()=>setExample(!example):undefined}/>
    <div className="fm"><RadarImport/></div>
  </>;
}
