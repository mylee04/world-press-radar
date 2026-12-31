'use client';

import { useState } from 'react';
import { approve, kst, missingFields, revise, type Batch } from '@/lib/foreign-monitor';
import type { Edition } from '@/lib/domestic-desk';
import { domesticReport, type ReportOptions } from '@/lib/domestic-report';
import { outline } from '@/lib/press-overview';
import { trialClip, trialLeads } from '@/lib/press-trial-clip';
import type { ClipPage } from '@/lib/press-ebook';
import suggestions from '@/data/domestic-summary-preview.json';
import { ForeignReport } from './foreign-report';
import { EbookActions } from './press-ebook';
import { WorkTitle } from './work-ui';
import styles from './press-trial.module.css';

export function TrialSteps({step}:{step:1|2|3}) {
  return <ol className={styles.steps} aria-label="가상 보고서 체험">
    {['기사 선정','요약 검수','보고서 저장'].map((label,i)=>
      <li key={label} aria-current={step===i+1?'step':undefined}><b>{i+1}</b>{label}</li>)}
  </ol>;
}

type Props = {
  batch:Batch; title:string; day:string; edition:Edition; reviewer:string;
  notes:Map<string,string>; back:()=>void; reset:()=>void; detailed:(batch:Batch)=>void;
};

const examples:Record<string,{summary:string}>=suggestions;

// Only the built-in fictional selection enters this component. Approval, reader
// access and revisions stay in memory and never use the customer endpoints.
export function PressTrial({batch,title,edition,day,reviewer,notes,back,reset,detailed}:Props) {
  const [entries,setEntries]=useState(()=>batch.entries.map(entry=>{
    const {url,title}=entry.article;
    return revise(entry,{
      reviewer:reviewer.trim()||'시연 담당자',basis:'가상 기사 시연용',rights:false,
      summary:notes.get(url)??examples[title]?.summary??trialLeads[title]??'',
    });
  }));
  const [confirmed,setConfirmed]=useState(false);
  const [clip,setClip]=useState<{url:string;page:ClipPage}>();
  const [error,setError]=useState('');
  const [approved,setApproved]=useState<ReportOptions>();
  const [posted,setPosted]=useState(false);
  const [reader,setReader]=useState(false);
  const digest=outline({rows:entries,edits:entries.map(({review})=>({
    include:true,summary:review.summary,urgent:review.urgent,
  }))});
  const invalid=entries.findIndex(entry=>missingFields(revise(entry,{rights:true})).length>0);
  const book=approved&&domesticReport(approved);
  function edit(i:number,summary:string){
    notes.set(entries[i].article.url,summary);
    setEntries(old=>old.map((e,j)=>i===j?revise(e,{summary}):e));
    setConfirmed(false);
  }
  function selectClip(url:string) {
    setConfirmed(false);setClip(undefined);setError('');
    const entry=entries.find(e=>e.article.url===url);
    if(!entry)return;
    try{setClip({url,page:trialClip(entry.article)});}
    catch{setError('가상 지면을 만들 수 없습니다. 지면 없이 계속할 수 있습니다.');}
  }
  function finish(){
    if(!batch.demo||!confirmed||invalid>=0||!entries.length)return;
    const options:ReportOptions={
      demo:true,partial:batch.partial,label:title,edition,issueDate:day,
      entries:entries.map(entry=>approve(revise(entry,{rights:true}))),
      approvedTime:Date.now(),overview:digest.overview,clips:clip?[clip.page]:[],
    };
    if(domesticReport(options)?.items.length!==entries.length){
      setError('선정 건수와 보고서 건수가 다릅니다. 선별 목록에서 기간을 확인하세요.');
      return;
    }
    setApproved(options);
    window.scrollTo(0,0);
  }
  function reopen(){
    setApproved(undefined);setConfirmed(false);setPosted(false);setReader(false);
    window.scrollTo(0,0);
  }
  return <div className="fm">
    <WorkTitle section="국내 기사">{approved?'보고서 저장':'선정 기사 검수'} <small>군포시 · 가상 예시</small></WorkTitle>
    <TrialSteps step={approved?3:2}/>
    {!approved?<section aria-label="선정 기사 검수" className={styles.editor}>
      <div className="fm-head">
        <h2>{edition==='전체'?'전체 기간':day+' '+edition} · 선정 {entries.length}건</h2>
        <button onClick={back}>← 기사 다시 고르기</button>
      </div>
      <p className="fm-dim">가상 기사 제목으로 미리 만든 요약입니다. 문구를 고치면 주요 동향에도 반영됩니다.</p>
      {entries.map(({article:a,review:r},i)=><article key={a.url}>
        <div className="fm-line">
          {r.urgent&&<strong className={styles.urgent}>긴급</strong>}
          <span>{a.source} · {kst(Date.parse(a.publicationDatetime))} KST</span>
          <span>{notes.has(a.url)?'직접 수정':examples[a.title]?'AI 요약 예시':'시연용 예문'}</span>
        </div>
        <h3>{i+1}. {a.title}</h3>
        <label>한국어 요약<textarea rows={2} maxLength={800} value={r.summary} onChange={e=>edit(i,e.target.value)}/></label>
      </article>)}
      <div className={styles.preview}>
        <strong>주요 동향 · 보도 묶음 {digest.groups}개</strong>
        <p>{digest.overview||'요약을 입력하면 주요 동향을 표시합니다.'}</p>
      </div>
      <label>가상 지면 추가 (선택)
        <select value={clip?.url??''} onChange={e=>selectClip(e.target.value)}>
          <option value="">웹 기사만 포함</option>
          {entries.map(({article:a},i)=><option key={a.url} value={a.url}>{i+1}. {a.title} · {a.source}</option>)}
        </select>
      </label>
      {clip&&<img className={styles.clip} alt={clip.page.page+' · '+clip.page.title} src={clip.page.image}/>}
      <p className="fm-dim">검수자 {entries[0]?.review.reviewer} · 이 화면에서만 연습합니다. 외부 전송은 꺼져 있습니다.</p>
      <label className="fm-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
        {clip?'요약과 가상 지면을 확인했습니다.':'요약을 확인했습니다.'}</label>
      {invalid>=0&&<p className="fm-warn" role="alert">{invalid+1}번 기사의 한국어 요약을 확인하세요.</p>}
      {error&&<p className="fm-warn" role="alert">{error}</p>}
      <div className="fm-tools">
        <button className="fm-primary" disabled={!confirmed||invalid>=0} onClick={finish}>시연용 보고서 승인</button>
        <button onClick={()=>detailed({...batch,entries})}>상세 검수실에서 열기</button>
      </div>
    </section>:<>
      <div className={styles.actions}>
        <div className="fm-head">
          <b>승인 완료 · 기기에 저장할 형식을 선택하세요.</b>
          <div className="fm-tools">
            <button onClick={reopen}>승인 해제 후 수정</button>
            <button onClick={()=>{if(window.confirm('체험 기록과 가상 게시를 지우고 처음부터 시작할까요?'))reset();}}>체험 초기화</button>
          </div>
        </div>
        <div className="fm-tools">
          <span role="status">직원 서가 체험 · {posted?'게시 중':'비공개'}</span>
          <button onClick={()=>{setReader(false);setPosted(!posted);}}>{posted?'가상 게시 회수':'가상 서가에 게시'}</button>
          {posted&&book&&(reader?<EbookActions report={book} clips={approved.clips} autoOpen onDismiss={()=>setReader(false)}/>:
            <button onClick={()=>setReader(true)}>직원으로 열람</button>)}
        </div>
        <p className="fm-dim">이 화면에서만 게시합니다. 수정하면 게시가 해제되며 저장한 파일은 남습니다.</p>
      </div>
      <ForeignReport domestic {...approved}/>
    </>}
  </div>;
}
