'use client';

import { useEffect, useRef, useState } from 'react';
import { briefCommand, briefEntries, correctionResult, firstReceipt, issueKey, issueRows, type Board, type Brief, type BriefWatch, type Edit, type Suggestion } from '@/lib/press-briefing';
import { activationNotice, defaultSchedule, issueFor, latestPrepared, nextIssue, type Issue, type Schedule } from '@/lib/press-schedule';
import { pressRowLimit } from '@/lib/press-limits';
import { koreanHolidays2027 } from '@/lib/agency-presets';
import { kst } from '@/lib/foreign-monitor';
import { semanticInput, type Watch } from '@/lib/press-match';
import { pressInsights } from '@/lib/press-insights';
import { PressReadiness } from './press-readiness';
import { PressSummary } from './press-summary';
import { outline } from '@/lib/press-overview';
import { selectionNotes } from '@/lib/press-review';
import demoSuggestions from '@/data/domestic-summary-preview.json';
import { PlateEditor } from './press-plates';
import type { ClipPage } from '@/lib/press-ebook';
import { ForeignReport } from './foreign-report';

const states={draft:'검수 대기',approved:'승인 완료',queued:'전송 예약',sending:'전송 중',sent:'수신 서버 접수',failed:'전송 결과 미확인'};
type Command=Record<string,unknown>;
type Props={visible:boolean;pending?:{current:boolean};watch:Watch;demo:boolean;local:boolean;loadClips:(q:Command)=>Promise<{clips:ClipPage[]}>;send:(q:Command)=>Promise<Board>};

const timestamp=(at:number)=>new Date(at+9*3600000).toISOString().slice(0,23).replace('T',' ');
function SelectionNotes({watch,issue,brief}:{watch:Watch;issue:Issue;brief?:Brief}){
  const notes=selectionNotes(watch.rows,issue,brief);
  if(!notes.length)return null;
  return <details className="pb-warn">
    <summary>{issue.day} {issue.edition} · 기사 판정과 집계 시간 확인 {notes.length}건</summary>
    <p>집계는 {kst(issue.end)} KST 직전까지입니다. {brief&&'이후 판정을 저장된 보고서에 자동으로 반영하지 않습니다.'}</p>
    {notes.map(({row:{article:a},reason})=><p key={a.url}><b>{reason}</b> · {a.source} · {kst(Date.parse(a.publicationDatetime))} · {a.title}</p>)}
  </details>;
}

function DeliveryEvidence({b}:{b:Brief}){
  const first=firstReceipt(b);
  const pending=b.corrections?.at(-1);
  const [clock,setClock]=useState(Date.now);
  useEffect(()=>{
    if(!pending||pending.receivedAt)return;
    setClock(Date.now());
    const timer=setInterval(()=>setClock(Date.now()),5000);
    return ()=>clearInterval(timer);
  },[pending?.requestedAt,pending?.receivedAt]);
  if(!b.deliveries?.length && !first && b.status!=='sent')return null;
  return <div>
    <strong>원본 접수 · {first?timestamp(first)+' KST · '+(first<=b.issue.due?'정시':'지연'):'미확인'}</strong>
    {b.original&&<p className="fm-dim">원본 승인 {timestamp(b.original.approvedAt)} · {b.original.reviewer} · {b.original.target.label}</p>}
    {b.corrections?.map((c,i)=>{
      const {elapsed,label}=correctionResult(c,Math.max(clock,c.requestedAt));
      return <p key={i}>
        <b>수정 {i+1}차 · {label}</b> ({Math.floor(elapsed/60000)}분 {Math.floor(elapsed/1000)%60}초)
        <br/>요청 기록 {timestamp(c.requestedAt)} · {c.by} · {c.reason}
        {c.receivedAt&&<><br/>수정본 재접수 {timestamp(c.receivedAt)}</>}
      </p>;
    })}
    {!!b.deliveries?.length&&<details>
      <summary>전송 시도 {b.deliveries.length}건 · 승인 및 응답 시각 (KST)</summary>
      {b.deliveries.map((d,i)=><p key={i}>
        <b>{d.revision?'수정 '+d.revision+'차':'원본'} · {d.target}</b>
        <br/>승인 {timestamp(d.approvedAt)} · {d.reviewer}
        <br/>전송 시작 {timestamp(d.startedAt)}
        <br/>{d.receivedAt?'수신 서버 접수 '+timestamp(d.receivedAt):d.resultAt?'접수 미확인 '+timestamp(d.resultAt):'응답 대기'}
        {d.httpStatus&&' · HTTP '+d.httpStatus}
        {d.files?.map(f=><span className="pb-file" key={f.format}>
          {d.receivedAt?'파일 대조 완료':'수신 미확인'} · {f.name} · {f.bytes.toLocaleString('ko-KR')}바이트<br/>SHA-256 {f.sha256}
        </span>)}
      </p>)}
    </details>}
    <p className="fm-dim">접수 시각은 등록된 수신 서버에서 성공 응답을 받은 시각입니다. 파일 전송은 각 파일의 검증값까지 일치해야 접수로 기록합니다. 기관 전산망 등록과 담당자 열람은 별도 확인이 필요합니다. 수정 요청 기록부터 재접수까지 10분은 내부 목표입니다.</p>
  </div>;
}

export function PressBriefings({visible,watch,demo,local,send,pending,loadClips}:Props) {
  const [board,setBoard]=useState<Board>();
  const [settings,setSettings]=useState<Schedule>(defaultSchedule);
  const [day,setDay]=useState('');
  const [holiday,setHoliday]=useState('');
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
  const localFiles=useRef(new Map<string,ClipPage[]>());
  const [loaded,setLoaded]=useState<{id:string;clips:ClipPage[]}>();
  const [plateError,setPlateError]=useState('');
  const now=demo?Date.parse(watch.scan!.at):Date.now();
  const s=board?.schedule??defaultSchedule;
  const b=board?.selected;
  const plateId=b?.plates?.id;
  const clips=plateId&&loaded?.id===plateId?loaded.clips:undefined;
  const waiting=!!plateId&&!clips;
  const formats=board?.target?.formats?.map(f=>({pdf:'PDF',ebook:'전자책 HTML',hwpx:'한글 HWPX'})[f]).join(' · ');
  useEffect(()=>{
    let current=true;
    setPlateError('');
    if(!editing||!plateId||!b||clips)return;
    const request=local?Promise.resolve({clips:localFiles.current.get(plateId)!}):
      loadClips({key:b.key,created:b.created,plateId});
    void request.then(data=>{if(current)setLoaded({id:plateId,clips:data.clips});})
      .catch(()=>{if(current)setPlateError('지면을 불러올 수 없습니다. 보고서를 닫았다가 다시 열거나 파일을 교체하세요.');});
    return ()=>{current=false;};
  },[editing,plateId,local]);
  const early=!!b&&earlyFor===b.key&&b.issue.due-b.issue.prepare>=120000;
  const correction=b?.corrections?.length??0;
  const retry=!!b&&!!b.deliveries?.some(d=>d.revision===correction && d.approvedAt===b.approvedAt);
  const sendTime=b&&!correction?b.issue.due-(early?120000:0):0;
  const viewOnly=!local&&board?.access==='viewer';
  const manage=local||!board?.access||board.access==='manager';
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
      const added=q.op==='attach'?(q.project as {clips:ClipPage[]}).clips:undefined;
      const ref=local&&added?{id:crypto.randomUUID(),sha256:'',count:added.length,bytes:0}:undefined;
      const data=local?briefCommand(w,command,now,undefined,ref):await send(command);
      if(seq!==sequence.current)return;
      if(local)storage.current=w.desk;
      if(plateId&&(q.op==='detach'||added))localFiles.current.delete(plateId);
      if(added&&data.selected?.plates){
        if(ref)localFiles.current.set(ref.id,added);
        setLoaded({id:data.selected.plates.id,clips:added});
      }else if(plateId!==data.selected?.plates?.id)setLoaded(undefined);
      if(demo && data.selected){
        const samples=demoSuggestions as Record<string,Suggestion>;
        data.selected.suggestions=Object.fromEntries(data.selected.rows.map((r,i)=>[i,samples[r.article.title]]));
      }
      if(!silent)setDaily(false);
      setBoard(data); setSettings(data.schedule);
      if(!day || q.op==='create' || q.op==='settings' || (q.op==='open'&&!silent))
        select(q.op==='settings'||(data.schedule.daily&&data.selected?.issue.edition==='석간')?
          latestPrepared(data.schedule,now):data.selected?.issue??latestPrepared(data.schedule,now));
      if(!silent || data.selected?.version!==b?.version) setRights(false);
      setUpdated(false);
      if(q.op==='create'||q.op==='revise'||q.op==='correction')setEditing(true);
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
  function includeHolidays(days:string[]){
    return [...new Set([...(settings.holidays??[]),...days])].sort();
  }
  function preset(morning:string){
    schedule({daily:true,weekdays:true,morning,holidays:includeHolidays(koreanHolidays2027)});
    setHoliday('');
  }
  let issue:Issue|undefined;
  let invalid='';
  if(day)try{issue=issueFor(s,day,edition);}catch(e){invalid=(e as Error).message;}
  const next=nextIssue(s,now);
  let activation='';
  if(!local && rescheduling && watch.auto && settings.enabled){
    try{activation=activationNotice(settings,now);}
    catch{activation='일정 입력값을 확인하세요.';}
  }
  const existing=issue&&board?.cards.find(c=>c.key===issueKey(issue));
  const count=b?.edits.filter(e=>e.include).length??0;
  const editor=b && b.status==='draft';
  const ready=b && !editor;
  const digest=editor?outline(b):undefined;
  const overview=b?.overview??digest?.overview??'';
  const fillable=b?.edits.filter((e,i)=>e.include&&!e.summary.trim()&&b.suggestions?.[i]?.summary).length??0;
  const missing=b?.edits.some((e,i)=>semanticInput(b.rows[i].article)&&!e.summary.trim()&&!b.suggestions?.[i]?.summary);
  const save=(op:'save'|'approve')=>b&&run({op,overview,edits:b.edits,reviewer:b.reviewer,basis:b.basis,rights,plateId,plateRights:!!clips&&rights},
    op==='approve'?'승인했습니다. 아래에서 문서를 확인하세요.':'초안을 저장했습니다.');
  const content=b&&editing;
  return <>
    {!local&&<PressReadiness watch={watch} board={board} demo={demo} local={local} alertsOnly={!visible}/>}
    <section hidden={!visible} className="pb" aria-label="조간·석간 보고서">
      <div className="fm-line pb-top">
        <h2>조간·석간 보고서</h2>
        <span className="pb-badge">{demo?'가상 예시':local?'현재 탭':s.enabled&&watch.auto?'자동 준비 중':'수동 준비'}</span>
        <button type="button" disabled={busy} onClick={()=>{if(mayLeave())void run({op:'open'});}}>새로고침</button>
      </div>
      {board&&<fieldset disabled={busy} className="pb-body">
        <div>
          <p><b>{s.daily?'하루 한 번 · 조간 합본 '+s.morning:'조간 '+s.morning+' · 석간 '+s.evening}</b>　{s.weekdays?'월~금':'매일'}{!!s.holidays?.length&&' · 휴무일 '+s.holidays.length+'일 제외'} · 마감 {s.lead}분 전 기사 집계 (한국 시간)</p>
          <p className="fm-dim">{local?'현재 탭에서만 연습할 수 있습니다. 저장한 초안과 승인 기록은 탭을 닫으면 사라집니다.':
            '다음 '+next.edition+' 집계 '+kst(next.end)+' · 마감 '+kst(next.due).slice(-5)+' · 최대 7일간 보관'}</p>
        </div>
        <details>
          <summary>기관별 발행 일정 설정</summary>
          <fieldset disabled={updated||!manage}>
            <div className="fm-tools">
              <button onClick={()=>preset('07:00')}>군포시 07:00</button>
              <button onClick={()=>preset('06:30')}>충청남도 06:30</button>
            </div>
            <p className="fm-dim">두 기관의 기본값은 평일 조간 합본으로, 2027년 공휴일을 휴무일에 추가합니다. 기관의 실제 휴무일을 확인한 뒤 적용하세요.</p>
            <div className="pb-fields">
              <label>발행 방식<select value={settings.daily?'once':'twice'} onChange={e=>schedule({daily:e.target.value==='once'})}>
                <option value="once">조간 합본 1회</option><option value="twice">조간·석간 2회</option>
              </select></label>
              <label>조간 마감<input type="time" value={settings.morning} onChange={e=>schedule({morning:e.target.value})}/></label>
              {!settings.daily&&<label>석간 마감<input type="time" value={settings.evening} onChange={e=>schedule({evening:e.target.value})}/></label>}
              <label>검수 시간 (분)<input type="number" min={0} max={180} value={settings.lead} onChange={e=>schedule({lead:Number(e.target.value)})}/></label>
              <label className="fm-check"><input type="checkbox" checked={settings.weekdays} onChange={e=>schedule({weekdays:e.target.checked})}/>평일만 발행</label>
            </div>
            <div className="pb-fields">
              <label>기관 휴무일<input type="date" value={holiday} onChange={e=>setHoliday(e.target.value)}/></label>
              <button disabled={!holiday} onClick={()=>{schedule({holidays:includeHolidays([holiday])});setHoliday('');}}>휴무일 추가</button>
              <button onClick={()=>schedule({holidays:includeHolidays(koreanHolidays2027)})}>2027년 공휴일 추가</button>
            </div>
            {!!settings.holidays?.length&&<details>
              <summary>휴무일 {settings.holidays.length}일 확인·삭제</summary>
              <div className="fm-tools">{settings.holidays.map(date=><button key={date} aria-label={date+' 휴무일 삭제'}
                onClick={()=>schedule({holidays:settings.holidays?.filter(d=>d!==date)})}>{date} ×</button>)}</div>
            </details>}
            <p className="fm-dim">조간 합본은 직전 발행일의 조간 집계 시각부터 이번 집계 직전까지의 보도를 포함합니다. 쉬는 날의 기사는 다음 발행일로 이월합니다. 저장된 회차와 전송 예약은 유지됩니다.</p>
            {activation&&<p className="fm-warn" role="alert">{activation}</p>}
            <div className="fm-tools">
              {!local&&<label className="fm-check"><input type="checkbox" disabled={!watch.auto} checked={watch.auto&&settings.enabled} onChange={e=>schedule({enabled:e.target.checked})}/>초안 자동 생성</label>}
              <button disabled={updated||!!holiday} onClick={()=>void run({op:'settings',schedule:settings},'발행 일정을 적용했습니다.')}>일정 적용</button>
              {(rescheduling||holiday)&&<button onClick={()=>{setSettings(s);setHoliday('');}}>취소</button>}
            </div>
            {!local&&!watch.auto&&<p className="fm-dim">프로필의 15분 자동 선별을 켜면 초안 자동 생성을 설정할 수 있습니다.</p>}
          </fieldset>
        </details>
        <div className="pb-picker">
          <label>발행일<input type="date" value={day} onChange={e=>setDay(e.target.value)}/></label>
          <label>회차<select value={edition} onChange={e=>setEdition(e.target.value as Issue['edition'])}>
            <option value="조간">{s.daily?'조간 합본':'조간'}</option>{!s.daily&&<option>석간</option>}
          </select></label>
          <button className="fm-primary" disabled={!issue||(!existing&&(issue.end>now||viewOnly))||dirty} onClick={()=>{
            if(existing){setEditing(true);void run({op:'open',key:existing.key});}
            else void run({op:'create',day,edition},'이 회차의 후보를 모았습니다.');
          }}>{existing?'보고서 열기':'초안 만들기'}</button>
          {board.cards.length>0&&<label>저장된 보고서<select value={b?.key??''} onChange={e=>{
            if(mayLeave()){setEditing(true);void run({op:'open',key:e.target.value});}
          }}>{board.cards.map(c=><option key={c.key} value={c.key}>{c.key} · {states[c.status]}{c.publishedAt?' · 서가 등록':''}</option>)}</select></label>}
        </div>
        <p className="fm-dim">{invalid || (issue && (existing?'저장된 회차가 있습니다.':
          kst(issue.start)+'부터 '+kst(issue.end)+' 전까지 · 전체 권역 후보 '+issueRows(watch,issue).length+'건'+(issue.end>now?' · 집계 후 생성 가능':'')))}</p>
        {visible&&issue&&!existing&&<SelectionNotes watch={watch} issue={issue}/>}
        {dirty&&<p className="pb-warn">저장하지 않은 변경 사항이 있습니다. {updated?'회차를 바꾸기 전에 초안을 저장하세요.':'먼저 일정을 적용하세요.'}</p>}
        {b&&<fieldset className="pb-issue" disabled={rescheduling}>
          <div className="fm-line pb-top">
            <strong>{b.key} · {states[b.status]} · 포함 {count}/{b.rows.length}건</strong>
            <button aria-expanded={editing} onClick={()=>setEditing(!editing)}>{editing?'접기':editor?(viewOnly?'초안 보기':'검수하기'):'승인본 보기'}</button>
          </div>
          {content&&<>
            <p className="fm-dim">{kst(b.issue.start)}부터 {kst(b.issue.end)} 전까지 · 마감 {kst(b.issue.due)} KST</p>
            {visible&&<SelectionNotes watch={watch} issue={b.issue} brief={b}/>}
            <DeliveryEvidence b={b}/>
            {waiting&&<p role="status" className={plateError?'pb-warn':'fm-dim'}>{plateError||'편집본을 불러오는 중입니다.'}</p>}
            {b.partial&&<p className="pb-warn">일부 자료입니다. 수집 누락, 최근 조회 시각과 보관 한도를 확인하세요.</p>}
            {editor&&<fieldset disabled={viewOnly}>
              <div className="fm-line">
                <p className="fm-dim">보관 중인 후보를 최대 {pressRowLimit}건까지 담습니다. 자동 요약은 포함된 기사부터 시작합니다. 다시 모으면 기존 편집 내용이 초기화됩니다.</p>
                <button onClick={()=>{if(window.confirm('이 초안의 편집 내용을 지우고 같은 기간의 후보를 다시 모을까요?'))void run({op:'rebuild'});}}>후보 다시 모으기</button>
              </div>
              <PlateEditor key={b.created} local={local} dirty={dirty} attached={b.plates?.count??0} clips={clips}
                attach={items=>void run({op:'attach',project:{version:1,clips:items},storageRights:true},'편집본을 연결했습니다. 발행일과 지면을 확인하세요.')}
                detach={()=>void run({op:'detach'},'편집본을 삭제했습니다.')}/>
              {b.rows.length===0?<p>이 기간에 보관된 웹 기사가 없습니다. 지면만으로도 승인할 수 있습니다.</p>:<>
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
                      <b>{i+1}. {r.article.source}</b>{r.match.kind==='review'&&<span>검토 후보</span>}<span>{kst(Date.parse(r.article.publicationDatetime))}</span>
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
              </>}
              {(!!b.rows.length||!!b.plates)&&<>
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
                <label className="fm-check"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/>{demo?'가상 기사로 승인 절차를 연습합니다.':b.plates?'웹 기사와 지면 편집본을 검수하고, 보관 및 제공 권한을 확인했습니다.':'주요 동향, 포함 기사의 원문과 요약, 제공 권한을 확인했습니다.'}</label>
                <div className="fm-tools">
                  <button onClick={()=>void save('save')}>초안 저장</button>
                  <button className="fm-primary" disabled={!manage||!rights||(!count&&!clips)||waiting} onClick={()=>void save('approve')}>{correction?'수정본 재승인':'보고서 승인'}</button>
                </div>
              </>}
            </fieldset>}
            {ready&&<>
              {b.issue.daily?<p className="fm-dim">하루 한 번 제공하는 조간 합본입니다.</p>:board.daily?<div className="fm-tools">
                <button aria-pressed={!daily} onClick={()=>setDaily(false)}>회차 승인본</button>
                <button aria-pressed={daily} onClick={()=>setDaily(true)}>조간·석간 통합 일일 브리핑</button>
              </div>:<p className="fm-dim">웹 기사만 담은 조간과 석간을 연속된 구간으로 모두 승인하면 일일 브리핑이 만들어집니다. 지면은 회차별 승인본에 포함됩니다.</p>}
              <p>{b.key} · 검수 {b.reviewer} · 승인 {kst(b.approvedAt!)} KST</p>
              {!(daily&&board.daily)&&<div className="pb-plates">
                <div className="fm-tools">
                  <b>전자책 {b.plates?'· 지면 '+b.plates.count+'건 포함':''}</b>
                  {manage&&!local&&<button disabled={b.status==='sending'||(waiting&&!b.publishedAt)} onClick={()=>{
                    const message=b.publishedAt?'내부 서가에서 이 판을 내릴까요? 이미 저장된 사본은 남습니다.':
                      '이 승인본을 현재 계정의 내부 서가에서 열람할 수 있도록 등록할까요?';
                    if(window.confirm(message))void run({op:b.publishedAt?'withdraw':'publish',confirm:true},
                      b.publishedAt?'서가에서 내렸습니다.':'내부 서가에 등록했습니다.');
                  }}>{b.publishedAt?'서가에서 내리기':'서가에 등록'}</button>}
                  <a href="/monitor/library/">내부 서가 보기</a>
                </div>
                <p className="fm-dim">{b.publishedAt?'등록 '+timestamp(b.publishedAt)+' KST · '+(b.publishedAt<=b.issue.due?'정시':'마감 후')+' · 수정 시 서가에서 내려갑니다.':
                  local?'이 화면에서는 전자책을 내 기기에 저장할 수 있습니다.':'현재 계정에서 최대 7일간 열람할 수 있습니다. 기관 전산망 등록은 별도입니다.'}</p>
              </div>}
              {b.status==='failed'&&<p className="pb-warn">전송 결과가 불확실합니다. 중복 전송을 피하려면 수신처에 접수 여부부터 확인하세요.</p>}
              <div className="fm-tools">
                {manage&&['approved','queued','failed'].includes(b.status)&&<button onClick={()=>{
                  if(window.confirm('승인과 대기 중인 전송 예약을 해제하고 수정할까요?'))void run({op:'revise'});
                }}>승인 해제 후 수정</button>}
                {manage&&b.status==='queued'&&<button onClick={()=>void run({op:'cancel'})}>전송 예약 취소</button>}
                {b.status==='queued'&&<span>전송 시작 예정 · {kst(b.dispatchAt??b.issue.due)} KST 이후</span>}
                {manage&&!(daily&&board.daily)&&board.target&&(b.status==='approved'||b.status==='failed')&&<>
                  {!correction&&b.issue.due>now&&b.issue.due-b.issue.prepare>=120000&&<label className="fm-check">
                    <input type="checkbox" checked={early} onChange={e=>setEarlyFor(e.target.checked?b.key:'')}/>
                    마감 2분 전부터 전송 (마감에 시작하면 접수가 늦어질 수 있습니다)
                  </label>}
                  <span>납품 방식 · {formats||'요약과 출처 링크만 전송'}</span>
                  {plateId&&!formats&&<span className="pb-warn">지면을 보내려면 파일 수신처를 등록하세요.</span>}
                  <button disabled={waiting||!!plateId&&!formats||!!b.original&&b.original.target.id!==board.target.id} onClick={()=>{
                    const confirmRetry=retry||b.status==='failed';
                    if(confirmRetry&&!window.confirm('수신처에 미접수 사실을 확인하고 승인본을 다시 검수하셨나요? 같은 발송 번호로 다시 시도합니다.'))return;
                    const message=board.target!.label+'에 '+(correction?'수정 '+correction+'차 ':'')+
                      (formats?'승인본의 요약, 링크 및 '+formats+(plateId?' (지면 포함)':'')+' 파일을':'승인한 요약과 출처, 링크를')+
                      (Date.now()>=sendTime?' 다음 점검 시':(' '+kst(sendTime)+' KST부터'))+' 전송할까요?';
                    if(window.confirm(message))void run({op:'queue',targetId:board.target!.id,formats:board.target!.formats,plateId,confirm:true,early,correction,retryReview:confirmRetry});
                  }}>{board.target.label}에 {correction?'수정본 재전송':now>=sendTime?'지금 전송':'전송 예약'}</button>
                  {b.original&&b.original.target.id!==board.target.id&&<span>원본의 수신처가 변경되어 재전송할 수 없습니다.</span>}
                </>}
                {b.target&&<span>수신처 · {b.target.label}</span>}
              </div>
              {manage&&b.status==='sent'&&firstReceipt(b)&&!daily&&<details>
                <summary>수정 요청 등록</summary>
                <form onSubmit={e=>{
                  e.preventDefault();
                  const data=new FormData(e.currentTarget);
                  void run({op:'correction',by:data.get('by'),reason:data.get('reason')},'수정 요청을 기록했습니다. 수정 후 재승인하고 전송을 확인하세요.');
                }}>
                  <p>등록 시각부터 재접수까지 측정합니다. 원본 접수 기록은 유지합니다. 다시 승인하고 전송에 동의하기 전까지 발송하지 않습니다.</p>
                  <div className="pb-fields">
                    <label>접수 담당자<input name="by" required maxLength={50}/></label>
                    <label>수정 요청 내용<input name="reason" required maxLength={300}/></label>
                    <button type="submit">요청 기록 후 수정</button>
                  </div>
                </form>
              </details>}
            </>}
            <details><summary>작업 이력</summary>{b.history.map((h,i)=><p key={i}>{timestamp(h.at)} · {h.event} {h.by}</p>)}</details>
          </>}
        </fieldset>}
        {!board.target&&<p className="fm-dim">외부 전송 꺼짐 · {local?'이 화면에서는 실제 발송할 수 없습니다.':'등록된 수신처가 없습니다. 승인 후 HWPX 또는 PDF로 저장할 수 있습니다.'}</p>}
      </fieldset>}
      {busy&&<p role="status">보고서를 확인하고 있습니다.</p>}
      {message&&<p role="status">{message}</p>}
      {error&&<p role="alert" className="fm-warn">{error}</p>}
    </section>
    {visible&&b&&ready&&editing&&!waiting&&(daily&&board?.daily?
      <ForeignReport domestic daily label={watch.criteria.name+' · 일일 브리핑'} demo={demo} partial={board.daily.partial}
        entries={board.daily.entries} scheduled={board.daily.issue} overview={board.daily.overview} approvedTime={board.daily.approvedTime}/>:
      <ForeignReport domestic clips={clips} daily={b.issue.daily} label={watch.criteria.name+(correction?' · 수정 '+correction+'차':'')} demo={demo} partial={b.partial}
        entries={briefEntries(b)} overview={b.overview} scheduled={b.issue} approvedTime={b.approvedAt}/>)}
  </>;
}
