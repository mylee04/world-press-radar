'use client';

import { useEffect, useRef, useState } from 'react';
import { briefCommand, briefEntries, issueKey, issueRows, type Board, type Brief, type BriefWatch, type Edit, type Suggestion } from '@/lib/press-briefing';
import { defaultSchedule, issueFor, latestPrepared, nextIssue, type Issue, type Schedule } from '@/lib/press-schedule';
import { kst } from '@/lib/foreign-monitor';
import { semanticInput, type Watch } from '@/lib/press-match';
import { pressInsights } from '@/lib/press-insights';
import { PressReadiness } from './press-readiness';
import { PressSummary } from './press-summary';
import { outline } from '@/lib/press-overview';
import demoSuggestions from '@/data/domestic-summary-preview.json';
import { ForeignReport } from './foreign-report';

const states={draft:'검수 대기',approved:'승인 완료',queued:'전송 예약',sending:'전송 중',sent:'수신 서버 접수',failed:'전송 결과 미확인'};
type Command=Record<string,unknown>;
type Props={pending?:{current:boolean};watch:Watch;demo:boolean;local:boolean;send:(q:Command)=>Promise<Board>};

export function PressBriefings({watch,demo,local,send,pending}:Props) {
  const [board,setBoard]=useState<Board>();
  const [settings,setSettings]=useState<Schedule>(defaultSchedule);
  const [day,setDay]=useState('');
  const [edition,setEdition]=useState<Issue['edition']>('석간');
  const [editing,setEditing]=useState(false);
  const [daily,setDaily]=useState(false);
  const [updated,setUpdated]=useState(false);
  const [earlyFor,setEarlyFor]=useState('');
  const [rights,setRights]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const storage=useRef<BriefWatch['desk']>(undefined);
  const sequence=useRef(0);
  const now=demo?Date.parse(watch.scan!.at):Date.now();
  const s=board?.schedule??defaultSchedule;
  const b=board?.selected;
  const early=!!b&&earlyFor===b.key&&b.issue.due-b.issue.prepare>=120000;
  const sendTime=b?b.issue.due-(early?120000:0):0;
  const rescheduling=JSON.stringify(settings)!==JSON.stringify(s);
  const dirty=updated || rescheduling;
  useEffect(()=>{
    if(pending)pending.current=dirty||busy;
    return ()=>{if(pending)pending.current=false;};
  },[pending,dirty,busy]);
  const mayLeave=()=>!dirty||window.confirm('저장하지 않은 수정 내용을 버릴까요?');
  function select(i:Issue){
    setDay(i.day); setEdition(i.edition);
  }
  async function run(q:Command,note='',silent=false) {
    const seq=++sequence.current;
    if(!silent){setBusy(true);setMessage('');}
    setError('');
    try{
      const command={key:b?.key,version:b?.version,created:b?.created,revision:board?.revision,...q};
      const w={...watch,desk:storage.current};
      const data=local?briefCommand(w,command,now):await send(command);
      if(seq!==sequence.current)return;
      if(local)storage.current=w.desk;
      if(demo && data.selected){
        const samples=demoSuggestions as Record<string,Suggestion>;
        data.selected.suggestions=Object.fromEntries(data.selected.rows.map((r,i)=>[i,samples[r.article.title]]));
      }
      if(!silent)setDaily(false);
      setBoard(data); setSettings(data.schedule);
      if(!day || q.op==='create' || q.op==='settings' || (q.op==='open'&&!silent))
        select(data.selected?.issue??latestPrepared(data.schedule,now));
      if(!silent || data.selected?.version!==b?.version) setRights(false);
      setUpdated(false);
      if(q.op==='create'||q.op==='revise')setEditing(true);
      if(!silent)setMessage(note);
    }catch(e){if(seq===sequence.current)setError((e as Error).message);}
    finally{if(seq===sequence.current)setBusy(false);}
  }
  async function suggestions(q?:Command){
    if(!b)return false;
    if(q){setBusy(true);setError('');}
    try{
      const result=await send({key:b.key,created:b.created,version:b.version,op:q?'summarize':'open',...q});
      const live=result.selected;
      if(!live || live.created!==b.created || live.key!==b.key || live.version!==b.version){
        setError('다른 담당자가 이 보고서를 변경했습니다. 새로고침해 주세요.');
        setBoard(old=>old&&old.selected?.created===b.created?{...old,generating:false}:old);
        return false;
      }
      setBoard(old=>old?.selected?.created===live.created && old.selected.key===live.key && old.selected.version===live.version?
        {...old,generating:result.generating,selected:{...old.selected,suggestions:live.suggestions}}:old);
      return true;
    }catch(e){setError((e as Error).message);return false;}
    finally{if(q)setBusy(false);}
  }
  useEffect(()=>{
    if(!board?.generating || busy || local || b?.status!=='draft') return;
    const timer=setInterval(()=>void suggestions(),5000);
    return ()=>clearInterval(timer);
  },[board?.generating,b?.created,b?.version,busy,local]);
  useEffect(()=>{
    if(!dirty) void run({op:'open'});
    return ()=>{sequence.current++;};
  },[watch.id,watch.auto]);
  useEffect(()=>{
    if(local || dirty || busy || !board) return;
    const timer=setTimeout(()=>void run({op:'open',key:editing?b?.key:undefined},'',true),b?.status==='queued'||b?.status==='sending'?12000:60000);
    return ()=>clearTimeout(timer);
  },[board,dirty,busy,local,day,edition,rights,editing,error]);
  useEffect(()=>{
    if(!dirty) return;
    const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',guard);
    return ()=>window.removeEventListener('beforeunload',guard);
  },[dirty]);
  function patch(v:Partial<Brief>) {
    if(!board || !b) return;
    sequence.current++;
    setBoard({...board,selected:{...b,...v}});
    setUpdated(true);setRights(false);setMessage('');setError('');
  }
  function editRows(edits:Edit[]){
    if(b?.overview && b.overview!==outline(b).overview &&
      !window.confirm('기사 구성이 바뀌면 직접 수정한 주요 동향을 다시 작성합니다. 계속할까요?'))return;
    patch({edits,overview:undefined});
  }
  function edit(index:number,change:Partial<Edit>) {
    editRows(b!.edits.map((e,i)=>i===index?{...e,...change}:e));
  }
  function schedule(change:Partial<Schedule>){
    sequence.current++;setSettings({...settings,...change});setMessage('');setError('');
  }
  let issue:Issue|undefined;
  let invalid='';
  if(day)try{issue=issueFor(s,day,edition);}catch(e){invalid=(e as Error).message;}
  const next=nextIssue(s,now);
  const existing=issue&&board?.cards.find(c=>c.key===issueKey(issue));
  const count=b?.edits.filter(e=>e.include).length??0;
  const editor=b && b.status==='draft';
  const ready=b && !editor;
  const digest=editor?outline(b):undefined;
  const overview=b?.overview??digest?.overview??'';
  const fillable=b?.edits.filter((e,i)=>e.include&&!e.summary.trim()&&b.suggestions?.[i]?.summary).length??0;
  const missing=b?.edits.some((e,i)=>semanticInput(b.rows[i].article)&&!e.summary.trim()&&!b.suggestions?.[i]?.summary);
  const save=(op:'save'|'approve')=>b&&run({op,overview,edits:b.edits,reviewer:b.reviewer,basis:b.basis,rights},
    op==='approve'?'승인했습니다. 아래에서 문서를 확인하세요.':'초안을 저장했습니다.');
  const content=b&&editing;
  return <>
    <PressReadiness watch={watch} board={board} demo={demo} local={local}/>
    <section className="pb" aria-label="조간·석간 보고서">
      <div className="fm-line pb-top">
        <h2>조간·석간 보고서</h2>
        <span className="pb-badge">{demo?'가상 예시':local?'현재 탭':s.enabled&&watch.auto?'자동 준비 중':'수동 준비'}</span>
        <button type="button" disabled={busy} onClick={()=>{if(mayLeave())void run({op:'open'});}}>새로고침</button>
      </div>
      {board&&<fieldset disabled={busy} className="pb-body">
        <div>
          <p><b>조간 {s.morning} · 석간 {s.evening}</b>　{s.weekdays?'월~금':'매일'} · 마감 {s.lead}분 전 기사 집계 (한국 시간)</p>
          <p className="fm-dim">{local?'현재 탭에서만 연습할 수 있습니다. 저장한 초안과 승인 기록은 탭을 닫으면 사라집니다.':
            '다음 '+next.edition+' 집계 '+kst(next.end)+' · 마감 '+kst(next.due).slice(-5)+' · 최대 7일간 보관'}</p>
        </div>
        <details>
          <summary>기관별 발행 일정 설정</summary>
          <fieldset className="pb-fields" disabled={updated}>
            <label>조간 마감<input type="time" value={settings.morning} onChange={e=>schedule({morning:e.target.value})}/></label>
            <label>석간 마감<input type="time" value={settings.evening} onChange={e=>schedule({evening:e.target.value})}/></label>
            <label>검수 시간 (분)<input type="number" min={0} max={180} value={settings.lead} onChange={e=>schedule({lead:Number(e.target.value)})}/></label>
            <label className="fm-check"><input type="checkbox" checked={settings.weekdays} onChange={e=>schedule({weekdays:e.target.checked})}/>평일만 발행</label>
            {!local&&<label className="fm-check"><input type="checkbox" disabled={!watch.auto} checked={watch.auto&&settings.enabled} onChange={e=>schedule({enabled:e.target.checked})}/>초안 자동 생성</label>}
            <button disabled={updated} onClick={()=>void run({op:'settings',schedule:settings},'새 회차부터 적용합니다.')}>일정 적용</button>
            {rescheduling&&<button onClick={()=>setSettings(s)}>취소</button>}
          </fieldset>
          <p className="fm-dim">평일 발행 시 월요일 조간에 주말 기사를 포함합니다. 기존 회차의 시각은 유지됩니다.
            {!local&&!watch.auto&&' 자동 생성은 프로필의 15분 자동 선별을 켜면 설정할 수 있습니다.'}</p>
        </details>
        <div className="pb-picker">
          <label>발행일<input type="date" value={day} onChange={e=>setDay(e.target.value)}/></label>
          <label>회차<select value={edition} onChange={e=>setEdition(e.target.value as Issue['edition'])}>
            <option>조간</option><option>석간</option>
          </select></label>
          <button className="fm-primary" disabled={!issue||(!existing&&issue.end>now)||dirty} onClick={()=>{
            if(existing){setEditing(true);void run({op:'open',key:existing.key});}
            else void run({op:'create',day,edition},'이 회차의 후보를 모았습니다.');
          }}>{existing?'보고서 열기':'초안 만들기'}</button>
          {board.cards.length>0&&<label>저장된 보고서<select value={b?.key??''} onChange={e=>{
            if(mayLeave()){setEditing(true);void run({op:'open',key:e.target.value});}
          }}>{board.cards.map(c=><option key={c.key} value={c.key}>{c.key} · {states[c.status]}</option>)}</select></label>}
        </div>
        <p className="fm-dim">{invalid || (issue && (existing?'저장된 회차가 있습니다.':
          kst(issue.start)+'부터 '+kst(issue.end)+' 전까지 · 전체 권역 후보 '+issueRows(watch,issue).length+'건'+(issue.end>now?' · 집계 후 생성 가능':'')))}</p>
        {dirty&&<p className="pb-warn">저장하지 않은 변경 사항이 있습니다. {updated?'회차를 바꾸기 전에 초안을 저장하세요.':'먼저 일정을 적용하세요.'}</p>}
        {b&&<fieldset className="pb-issue" disabled={rescheduling}>
          <div className="fm-line pb-top">
            <strong>{b.key} · {states[b.status]} · 포함 {count}/{b.rows.length}건</strong>
            <button aria-expanded={editing} onClick={()=>setEditing(!editing)}>{editing?'접기':editor?'검수하기':'승인본 보기'}</button>
          </div>
          {content&&<>
            <p className="fm-dim">{kst(b.issue.start)}부터 {kst(b.issue.end)} 전까지 · 마감 {kst(b.issue.due)} KST</p>
            {b.partial&&<p className="pb-warn">일부 자료입니다. 수집 누락, 최근 조회 시각과 보관 한도를 확인하세요.</p>}
            {editor&&<>
              <div className="fm-line">
                <p className="fm-dim">생성 당시의 후보를 최대 50건까지 담습니다. 다시 모으면 기존 편집 내용이 초기화됩니다.</p>
                <button onClick={()=>{if(window.confirm('이 초안의 편집 내용을 지우고 같은 기간의 후보를 다시 모을까요?'))void run({op:'rebuild'});}}>후보 다시 모으기</button>
              </div>
              {b.rows.length===0?<p>이 기간에 보관된 후보가 없습니다. 수집 상태와 기간을 확인하세요.</p>:<>
                <p className="pb-draft">{pressInsights(b.rows,demo).draft}</p>
                <div className="fm-tools">
                  {board.generating&&<span role="status">기사별 AI 초안을 만들고 있습니다. 검수 중인 내용은 유지됩니다.</span>}
                  {board.summaryAvailable&&missing&&!board.generating&&<button onClick={()=>void suggestions({})}>남은 제목 요약</button>}
                  {!!fillable&&<button onClick={()=>editRows(b.edits.map((e,i)=>e.include&&!e.summary.trim()&&b.suggestions?.[i]?.summary?
                    {...e,summary:b.suggestions[i].summary}:e))}>빈 요약 {fillable}건에 AI 초안 반영</button>}
                </div>
                <p className="fm-dim">{demo?'가상 기사로 미리 생성한 예시입니다. ':local?'파일 분석에서는 요약을 직접 작성하세요. ':board.summaryAvailable?'':'현재 요약 모델을 사용할 수 없습니다. '}
                  제목 기반 초안은 기사 본문을 읽지 않았습니다. 원문에서 주체, 수치, 추진 단계와 인용을 대조하세요.</p>
                {b.rows.map((r,i)=>{
                  const v=b.edits[i];
                  return <article key={b.created+r.article.url}>
                    <div className="fm-line">
                      <b>{i+1}. {r.article.source}</b><span>{kst(Date.parse(r.article.publicationDatetime))}</span>
                      <label className="fm-check"><input type="checkbox" checked={v.include} onChange={e=>edit(i,{include:e.target.checked})}/>포함</label>
                      <label className="fm-check"><input type="checkbox" checked={v.urgent} disabled={!v.include} onChange={e=>edit(i,{urgent:e.target.checked})}/>긴급</label>
                    </div>
                    <strong>{demo?r.article.title:<a href={r.article.url} target="_blank" rel="noreferrer">{r.article.title}</a>}</strong>
                    {v.include&&semanticInput(r.article)&&<PressSummary suggestion={b.suggestions?.[i]} current={v.summary} available={board.summaryAvailable}
                      running={board.generating} apply={summary=>edit(i,{summary})}
                      generate={text=>suggestions({index:i,text,permitted:true})}/>}
                    {v.include&&<label>검수 요약 {i+1}<textarea rows={2} maxLength={800} value={v.summary} placeholder="원문에서 확인한 사실을 한국어로 작성하세요." onChange={e=>edit(i,{summary:e.target.value})}/></label>}
                  </article>;
                })}
                <div className="ps-overview">
                  <div className="fm-line"><b>주요 동향 · 요약 {digest?.total}건 · 보도 묶음 {digest?.groups}개</b>
                    {overview!==digest?.overview&&<button onClick={()=>patch({overview:undefined})}>자동 구성으로 돌아가기</button>}</div>
                  <p className="fm-dim">검수 요약을 바탕으로 긴급 표시와 보도 건수를 고려해 최대 3개 주제를 제안합니다. 승인 전 문구를 확인하세요.</p>
                  <label>브리핑 문안<textarea rows={4} maxLength={3000} placeholder="검수 요약을 입력하면 여기에 주요 동향이 정리됩니다." value={overview}
                    onChange={e=>patch({overview:e.target.value})}/></label>
                </div>
                <div className="pb-fields">
                  <label>검수자<input maxLength={50} value={b.reviewer} onChange={e=>patch({reviewer:e.target.value})}/></label>
                  <label>제공 근거<input maxLength={200} placeholder="계약명 또는 이용허락 범위" value={b.basis} onChange={e=>patch({basis:e.target.value})}/></label>
                </div>
                <label className="fm-check"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/>{demo?'가상 기사로 승인 절차를 연습합니다.':'주요 동향, 포함 기사의 원문과 요약, 제공 권한을 확인했습니다.'}</label>
                <div className="fm-tools">
                  <button onClick={()=>void save('save')}>초안 저장</button>
                  <button className="fm-primary" disabled={!rights||!count} onClick={()=>void save('approve')}>보고서 승인</button>
                </div>
              </>}
            </>}
            {ready&&<>
              {board.daily?<div className="fm-tools">
                <button aria-pressed={!daily} onClick={()=>setDaily(false)}>회차 승인본</button>
                <button aria-pressed={daily} onClick={()=>setDaily(true)}>조간·석간 통합 일일 브리핑</button>
              </div>:<p className="fm-dim">같은 날의 조간과 석간을 연속된 집계 구간으로 모두 승인하면 일일 브리핑이 만들어집니다.</p>}
              <p>{b.key} · 검수 {b.reviewer} · 승인 {kst(b.approvedAt!)} KST</p>
              {b.status==='failed'&&<p className="pb-warn">전송 결과가 불확실합니다. 중복 전송을 피하려면 수신처에 접수 여부부터 확인하세요.</p>}
              <div className="fm-tools">
                {['approved','queued','failed'].includes(b.status)&&<button onClick={()=>{
                  if(window.confirm('승인과 대기 중인 전송 예약을 해제하고 수정할까요?'))void run({op:'revise'});
                }}>승인 해제 후 수정</button>}
                {b.status==='queued'&&<button onClick={()=>void run({op:'cancel'})}>전송 예약 취소</button>}
                {b.status==='queued'&&<span>전송 시작 예정 · {kst(b.dispatchAt??b.issue.due)} KST 이후</span>}
                {!(daily&&board.daily)&&board.target&&(b.status==='approved'||b.status==='failed')&&<>
                  {b.issue.due>now&&b.issue.due-b.issue.prepare>=120000&&<label className="fm-check">
                    <input type="checkbox" checked={early} onChange={e=>setEarlyFor(e.target.checked?b.key:'')}/>
                    마감 2분 전부터 전송 (마감에 시작하면 접수가 늦어질 수 있습니다)
                  </label>}
                  <button onClick={()=>{
                    if(window.confirm(board.target!.label+'에 승인한 요약과 출처, 링크를 '+(Date.now()>=sendTime?'다음 점검 시':kst(sendTime)+' KST부터')+' 전송할까요?'))
                      void run({op:'queue',targetId:board.target!.id,confirm:true,early});
                  }}>{board.target.label}에 {now>=sendTime?'지금 전송':'전송 예약'}</button>
                </>}
                {b.target&&<span>수신처 · {b.target.label}</span>}
              </div>
            </>}
            <details><summary>작업 이력</summary>{b.history.map((h,i)=><p key={i}>{kst(h.at)} · {h.event} {h.by}</p>)}</details>
          </>}
        </fieldset>}
        {!board.target&&<p className="fm-dim">외부 전송 꺼짐 · {local?'이 화면에서는 실제 발송할 수 없습니다.':'등록된 수신처가 없습니다. 승인 후 HWPX 또는 PDF로 저장할 수 있습니다.'}</p>}
      </fieldset>}
      {busy&&<p role="status">보고서를 확인하고 있습니다.</p>}
      {message&&<p role="status">{message}</p>}
      {error&&<p role="alert" className="fm-warn">{error}</p>}
    </section>
    {b&&ready&&editing&&(daily&&board?.daily?
      <ForeignReport domestic daily label={watch.criteria.name+' · 일일 브리핑'} demo={demo} partial={board.daily.partial}
        entries={board.daily.entries} scheduled={board.daily.issue} overview={board.daily.overview} approvedTime={board.daily.approvedTime}/>:
      <ForeignReport domestic label={watch.criteria.name} demo={demo} partial={b.partial}
        entries={briefEntries(b)} overview={b.overview} scheduled={b.issue} approvedTime={b.approvedAt}/>)}
  </>;
}
