'use client';

import { PressPeriods } from './press-periods';
import { WorkTitle } from './work-ui';
import { useEffect, useRef, useState } from 'react';
import { useCustomerAccess } from './customer-access-provider';
import { PolicyCoverage } from './policy-coverage';
import { ReleaseImpact } from './release-impact';
import { kst, terms } from '@/lib/foreign-monitor';
import { isDomesticInput } from '@/lib/domestic-profile';
import { dayMs, minimumSimilarity, decideStudy, type AnalysisBoard, type AnalysisHit, type Study, type StudyProfile } from '@/lib/press-analysis';
import sample from '@/data/analysis-preview.json';

type Kind=Study['kind'];
type Command=Record<string,unknown>;
const clock=(ms:number)=>kst(ms).replace(' ','T');
const time=(v:string)=>Date.parse(v+':00+09:00');
const sourceKind=(p:StudyProfile)=>isDomesticInput(p.input)?'국내':'해외';

async function request(command:Command):Promise<AnalysisBoard>{
  const res=await fetch('/api/customer/press/?scope=analysis',{method:'POST',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({...command,action:'analysis'})});
  const value=await res.json().catch(()=>null);
  if(!res.ok||!value?.studies)throw Error(res.status===401?'다시 로그인해 주세요.':value?.message||'분석 서버에 연결할 수 없습니다.');
  return value;
}

function NewStudy({profiles,kind,create,close}:{profiles:StudyProfile[];kind:Kind;create:(q:Command)=>void;close:()=>void}){
  const release=kind==='release';
  const [start,setStart]=useState(()=>release?'':clock(Date.now()-dayMs));
  const [end,setEnd]=useState(()=>clock(Date.now()+2*dayMs));
  const [ids,setIds]=useState(()=>profiles.map(p=>p.id));
  return <form className="an-form" onSubmit={e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    create({op:'create',kind,name:data.get('name'),agency:data.get('agency')||'',message:data.get('message'),
      aliases:terms(String(data.get('aliases'))),strictTerms:data.has('strictTerms'),profiles:ids,start:time(start),end:time(end)});
  }}>
    <h2>{release?'보도자료 등록':'정책 주제 등록'}</h2>
    {release&&<label>배포 기관<input required name="agency" maxLength={80} placeholder="기관 비교에 사용할 이름"/></label>}
    <label>{release?'보도자료 제목':'정책명'}<input required name="name" minLength={3} maxLength={160}
      placeholder={release?'예시) 어린이보호구역 안전 점검 확대':'예시) 수도권 대중교통 정기권 확대'}/></label>
    <label>{release?'핵심 발표 내용':'정책 설명'} (선택)
      <textarea name="message" maxLength={400} rows={2} placeholder="다른 표현으로 쓴 보도를 찾을 수 있도록 핵심 내용을 한두 문장으로 적으세요."/></label>
    <label>같은 의미의 표현 (선택)
      <input name="aliases" maxLength={2000} placeholder="예시) 대중교통 정기권, transit pass, 交通定期券"/></label>
    <p>쉼표로 구분해 최대 20개까지 넣을 수 있습니다. 한 표현만 일치해도 후보가 되므로 구체적인 표현을 권합니다.</p>
    <label className="fm-check"><input name="strictTerms" type="checkbox"/>등록한 이름이나 표현이 제목에 들어간 기사만 포함</label>
    <div className="an-period">
      <label>{release?'배포 시각':'분석 시작'} (KST)<input type="datetime-local" required value={start} onChange={e=>{
        setStart(e.target.value);
        if(release&&Number.isFinite(time(e.target.value)))setEnd(clock(time(e.target.value)+3*dayMs));
      }}/></label>
      <label>분석 종료 (KST)<input type="datetime-local" required value={end} onChange={e=>setEnd(e.target.value)}/></label>
    </div>
    <p>최근 7일 이내에 시작하는 최대 7일 구간입니다. 종료 시각에 발행된 기사는 다음 구간에 속합니다.</p>
    <fieldset><legend>분석할 선별 프로필</legend>
      {profiles.map(p=><label className="fm-check" key={p.id}>
        <input type="checkbox" checked={ids.includes(p.id)} onChange={e=>setIds(e.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))}/>
        {sourceKind(p)} · {p.name} · {p.auto?'자동 선별':'수동 선별'}{p.failed?' · 최근 조회 실패':''}
      </label>)}
    </fieldset>
    <p>저장하면 보관 중인 제목부터 분석합니다. 이후 선택한 프로필이 조회될 때마다 해당 회차의 전체 제목에서도 후보를 찾습니다. 본문이나 비공개 자료는 입력하지 마세요.</p>
    <div className="fm-tools"><button type="submit" className="fm-primary" disabled={!ids.length}>저장하고 분석</button>
      <button type="button" onClick={close}>취소</button></div>
  </form>;
}

function Workspace({demo,initial,showExamples}:{demo:boolean;initial:Kind;showExamples?:()=>void}){
  const [board,setBoard]=useState<AnalysisBoard|undefined>(()=>demo?structuredClone(sample) as AnalysisBoard:undefined);
  const [kind,setKind]=useState(initial);
  const [selected,setSelected]=useState('');
  const [reviewer,setReviewer]=useState(demo?'예시 담당자':'');
  const [form,setForm]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const operator=useRef<HTMLInputElement>(null);
  const sequence=useRef(0);
  const list=board?.studies.filter(s=>s.kind===kind)??[];
  const current=list.find(s=>s.id===selected)??list[0];
  const profiles=board?.profiles.filter(p=>current?.profiles.includes(p.id))??[];
  const running=!!board?.pending.length||!!board?.profiles.some(p=>p.running);
  const release=kind==='release';
  const viewer=!demo&&board?.access==='viewer';
  const ongoing=profiles.some(p=>p.auto) && !!current && current.end>(board?.now??0);
  const missingScope=new Set(profiles.map(sourceKind)).size<2;
  async function update(command:Command={op:'open'},silent=false){
    if(demo)return;
    const n=++sequence.current;
    if(!silent){setBusy(true);setNotice('');}
    setError('');
    try{
      const value=await request(command);
      if(n!==sequence.current)return;
      setBoard(value);
      if(command.op==='create'){setSelected(value.studies[0]?.id??'');setForm(false);setNotice('분석을 등록했습니다.');}
      if(command.op==='scan')setNotice('선택한 자료 중 조회 가능한 프로필의 선별을 시작했습니다.');
      if(command.op==='decide') setNotice('이번 분석에 판정을 저장했습니다.');
      if(command.op==='track')setNotice('정기 집계에 포함했습니다. 이후 판정도 반영합니다.');
      if(command.op==='forget')setNotice('선택한 분석의 정기 집계를 삭제했습니다.');
      if(command.op==='remove'){setSelected('');setNotice('분석을 삭제했습니다.');}
    }catch(e){if(n===sequence.current)setError((e as Error).message);}
    finally{if(n===sequence.current)setBusy(false);}
  }
  useEffect(()=>{void update();return ()=>{sequence.current++;};},[demo]);
  useEffect(()=>{
    if(demo||busy||!board||error||form||(!running&&!ongoing))return;
    const timer=setTimeout(()=>void update({op:'open'},true),running?3800:60000);
    return ()=>clearTimeout(timer);
  },[board,busy,error,demo,form,running,ongoing]);
  function decide(h:AnalysisHit,result:AnalysisHit['relevant']){
    if(!current||!board)return;
    if(!reviewer.trim()){
      operator.current?.focus();setError('먼저 검수자 이름 또는 업무 ID를 입력하세요.');return;
    }
    const command={op:'decide',id:current.id,revision:current.revision,reviewer,at:h.row.at,
      url:h.row.article.url,title:h.row.article.title,result};
    if(demo){
      const next=structuredClone(board);
      decideStudy(next.studies.find(s=>s.id===current.id)!,command,board.now);
      setBoard(next);setError('');setNotice('예시 판정은 이 화면에서만 유지됩니다.');
    }else void update(command);
  }
  return <div className="fm an">
    <WorkTitle section="정책·홍보 분석">정책 보도와 홍보 성과 {demo&&<small>가상 예시</small>}</WorkTitle>
    <header className="fm-head work-actions">
      <div className="fm-tools">
        {showExamples&&<button disabled={busy} onClick={showExamples}>{demo?'내 분석으로 돌아가기':'예시 보기'}</button>}
        {demo&&!showExamples&&<a href="/access/">로그인 후 등록하기</a>}
        {!demo&&<button disabled={busy} onClick={()=>void update()}>새로고침</button>}
      </div>
    </header>
    <fieldset disabled={busy}>
      <div className="an-switch">
        <div className="fm-switch" role="group" aria-label="분석 유형">
          {(['policy','release'] as const).map(k=><button key={k} aria-pressed={kind===k} disabled={form}
            onClick={()=>{setKind(k);setSelected('');setNotice('');setError('');}}>
            {k==='policy'?'국내외 정책 비교':'보도자료 확산'}</button>)}
        </div>
        {!demo&&!form&&board?.access!=='viewer'&&!!board?.profiles.length&&<button className="fm-primary" onClick={()=>{setForm(true);setNotice('');setError('');}}>
          {release?'보도자료 등록':'정책 주제 등록'}</button>}
      </div>
      {demo&&<p className="an-note">가상 기사와 판정으로 구성한 체험 화면입니다. 수치와 검수 결과는 실제 기관의 성과와 무관합니다.</p>}
      {board&&form&&<NewStudy profiles={board.profiles} kind={kind} create={q=>void update(q)} close={()=>{setForm(false);setError('');}}/>}
      {board&&!form&&!current&&<div className="an-empty"><h2>{release?'보도자료를 등록하면 게재 현황을 비교할 수 있습니다.':'한 정책이 나라별로 어떻게 보도됐는지 확인하세요.'}</h2>
        <p>{viewer?'관리자가 공유한 분석이 없습니다.':board.profiles.length?'위 등록 버튼에서 주제와 기간, 사용할 선별 프로필을 지정하세요.':'먼저 기관별 기사 선별에서 국내 또는 해외 프로필을 만드세요.'}</p>
        <div className="fm-tools"><a href="/monitor/match/">국내 기사 선별</a><a href="/monitor/match/?scope=world">해외 기사 선별</a></div>
      </div>}
      {board&&current&&!form&&<div className="an-card">
        <div className="an-grid"><label>{release?'비교할 보도자료':'정책 주제'}
          <select value={current.id} onChange={e=>{setSelected(e.target.value);setNotice('');setError('');}}>
            {list.map(s=><option key={s.id} value={s.id}>{release?s.agency+' · ':''}{s.name}</option>)}
          </select></label>
          {viewer?<span>조회 전용 계정</span>:<label>검수자<input ref={operator} maxLength={50} placeholder="이름 또는 업무 ID" value={reviewer} onChange={e=>setReviewer(e.target.value)}/></label>}
        </div>
        <div className="an-meta">
          <b>{kst(current.start)} ~ {kst(current.end)} KST</b>
          <span>{current.end<=board.now?'집계 기간 종료':ongoing?'자동 선별 연동':'수동 선별'}</span>
          {!demo&&board.access!=='viewer'&&<button onClick={()=>void update({op:'scan',id:current.id})} disabled={running}>지금 조회</button>}
        </div>
        <details key={current.id}>
          <summary>분석 조건과 자료 범위 · 프로필 {profiles.length}개</summary>
          <p>{current.message||current.name}</p>
          {!!current.aliases.length&&<p>일치 표현 · {current.aliases.join(' / ')}</p>}
          <p>{current.strictTerms?'등록한 분석명이나 일치 표현이 제목에 있는 기사만 표시합니다.':
            '등록한 이름이나 표현이 제목에 있거나 의미 유사도가 '+minimumSimilarity[current.kind].toFixed(2)+' 이상이면 후보에 넣습니다.'} 점수는 확률이 아닙니다. 기사 선별 판정과 이번 분석의 판정은 구분됩니다.</p>
          {current.model&&<p>의미 모델 · {current.model}</p>}
          {profiles.map(p=><p key={p.id}>{sourceKind(p)} · {p.name} · {p.auto?'자동':'수동'} · {current.scans[p.id]?
            '조회 '+kst(current.scans[p.id])+' KST':'보관 목록만 사용'}{p.failed?' · 조회 실패':''}{(p.trimmed||p.partial)?' · 일부 자료':''}</p>)}
          <p>분석별 최대 100건을 7일간 보관합니다. 기간 종료 7일 후 분석과 세부 판정이 만료됩니다. 프로필 삭제 시 연결된 정기 집계도 삭제됩니다.</p>
          {!demo&&board.access==='manager'&&<button onClick={()=>{if(window.confirm('이 분석과 관련성 판정, 연결된 정기 집계를 삭제할까요?'))void update({op:'remove',id:current.id,revision:current.revision});}}>분석 삭제</button>}
        </details>
        {!release&&missingScope&&<p className="an-warning">국내외를 비교하려면 두 범위의 프로필을 모두 선택해 등록하세요.</p>}
        {!demo&&profiles.some(p=>!current.scans[p.id])&&<p className="an-note">일부 프로필은 보관 목록만 반영했습니다. ‘지금 조회’로 새 기사를 확인하세요.</p>}
        {current.fallback&&<p className="an-warning">초기 의미 분석에 실패해 보관 기사에는 일치 표현만 적용했습니다.</p>}
        {(profiles.some(p=>p.failed||p.partial||p.trimmed)||current.limited)&&<p className="an-warning">조회 실패나 보관 한도로 일부 기사가 빠졌을 수 있습니다. 자료 범위를 확인하세요.</p>}
      </div>}
      {board&&!form&&<PressPeriods key={kind} board={board} kind={kind} current={current} demo={demo} update={q=>void update(q)}/>}
    </fieldset>
    <div role="status" className="an-status">{busy?'처리하고 있습니다.':running?'자료를 조회하고 있습니다.':notice}</div>
    {error&&<p role="alert" className="fm-warn">{error}</p>}
    {current&&!form&&<fieldset disabled={busy} key={current.id}>
      {release?<ReleaseImpact reports={list} selectedId={current.id} demo={demo} onDecision={viewer?undefined:decide}/>:
        <PolicyCoverage hits={current.hits} topic={current.name} demo={demo} onDecision={viewer?undefined:decide}/>}
    </fieldset>}
  </div>;
}

export function AnalysisWorkspace({initial}:{initial:Kind}){
  const {isReady,hasToken}=useCustomerAccess();
  const [example,setExample]=useState(false);
  if(!isReady)return <p role="status">권한을 확인하고 있습니다.</p>;
  const demo=!hasToken||example;
  return <Workspace key={String(demo)} demo={demo} initial={initial} showExamples={hasToken?()=>setExample(!example):undefined}/>;
}
