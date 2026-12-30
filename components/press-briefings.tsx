'use client';

import { useEffect, useRef, useState } from 'react';
import { briefCommand, briefEntries, issueKey, issueRows, type Board, type Brief, type BriefWatch, type Edit } from '@/lib/press-briefing';
import { defaultSchedule, issueFor, latestPrepared, nextIssue, type Issue, type Schedule } from '@/lib/press-schedule';
import { kst } from '@/lib/foreign-monitor';
import type { Watch } from '@/lib/press-match';
import { pressInsights } from '@/lib/press-insights';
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
  const [updated,setUpdated]=useState(false);
  const [rights,setRights]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const storage=useRef<BriefWatch['desk']>(undefined);
  const sequence=useRef(0);
  const now=demo?Date.parse(watch.scan!.at):Date.now();
  const s=board?.schedule??defaultSchedule;
  const b=board?.selected;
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
  function edit(index:number,change:Partial<Edit>) {
    patch({edits:b!.edits.map((e,i)=>i===index?{...e,...change}:e)});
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
  const save=(op:'save'|'approve')=>b&&run({op,edits:b.edits,reviewer:b.reviewer,basis:b.basis,rights},
    op==='approve'?'승인했습니다. 아래에서 문서를 확인하세요.':'초안을 저장했습니다.');
  const content=b&&editing;
  return <>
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
                {b.rows.map((r,i)=>{
                  const v=b.edits[i];
                  return <article key={r.article.url}>
                    <div className="fm-line">
                      <b>{i+1}. {r.article.source}</b><span>{kst(Date.parse(r.article.publicationDatetime))}</span>
                      <label className="fm-check"><input type="checkbox" checked={v.include} onChange={e=>edit(i,{include:e.target.checked})}/>포함</label>
                      <label className="fm-check"><input type="checkbox" checked={v.urgent} disabled={!v.include} onChange={e=>edit(i,{urgent:e.target.checked})}/>긴급</label>
                    </div>
                    <strong>{demo?r.article.title:<a href={r.article.url} target="_blank" rel="noreferrer">{r.article.title}</a>}</strong>
                    {v.include&&<label>검수 요약 {i+1}<textarea rows={2} maxLength={800} value={v.summary} placeholder="원문에서 확인한 사실을 한국어로 작성하세요." onChange={e=>edit(i,{summary:e.target.value})}/></label>}
                  </article>;
                })}
                <div className="pb-fields">
                  <label>검수자<input maxLength={50} value={b.reviewer} onChange={e=>patch({reviewer:e.target.value})}/></label>
                  <label>제공 근거<input maxLength={200} placeholder="계약명 또는 이용허락 범위" value={b.basis} onChange={e=>patch({basis:e.target.value})}/></label>
                </div>
                <label className="fm-check"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/>{demo?'가상 기사로 승인 절차를 연습합니다.':'포함한 모든 기사의 원문과 요약, 제공 권한을 확인했습니다.'}</label>
                <div className="fm-tools">
                  <button onClick={()=>void save('save')}>초안 저장</button>
                  <button className="fm-primary" disabled={!rights||!count} onClick={()=>void save('approve')}>보고서 승인</button>
                </div>
              </>}
            </>}
            {ready&&<>
              <p>검수 {b.reviewer} · 승인 {kst(b.approvedAt!)} KST</p>
              {b.status==='failed'&&<p className="pb-warn">전송 결과가 불확실합니다. 중복 전송을 피하려면 수신처에 접수 여부부터 확인하세요.</p>}
              <div className="fm-tools">
                {['approved','queued','failed'].includes(b.status)&&<button onClick={()=>{
                  if(window.confirm('승인과 대기 중인 전송 예약을 해제하고 수정할까요?'))void run({op:'revise'});
                }}>승인 해제 후 수정</button>}
                {b.status==='queued'&&<button onClick={()=>void run({op:'cancel'})}>전송 예약 취소</button>}
                {board.target&&(b.status==='approved'||b.status==='failed')&&<button onClick={()=>{
                  if(window.confirm(board.target!.label+'에 승인한 요약과 출처, 링크를 '+(now>=b.issue.due?'지금':'마감 시각에')+' 전송할까요?'))
                    void run({op:'queue',targetId:board.target!.id,confirm:true});
                }}>{board.target.label}에 {now>=b.issue.due?'지금 전송':'전송 예약'}</button>}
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
    {b&&ready&&editing&&<ForeignReport domestic label={watch.criteria.name} demo={demo} partial={b.partial}
      entries={briefEntries(b)} scheduled={b.issue} approvedTime={b.approvedAt}/>}
  </>;
}
