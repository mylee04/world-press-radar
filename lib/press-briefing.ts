import { isKorea, missingFields, readEntry, type Entry } from './foreign-monitor';
import { lastChoice, selectedRow, type Screened, type Watch } from './press-match';
import { defaultSchedule, issueFor, latestPrepared, parseSchedule, type Issue, type Schedule } from './press-schedule';

export type Edit = {include:boolean; urgent:boolean; summary:string};
export type Suggestion = {summary:string; model:string; source:'title'|'text'};
export type Target = {id:string; label:string};
export type Brief = {
  key:string; issue:Issue; version:number; created:number; partial:boolean;
  rows:Screened[]; edits:Edit[]; reviewer:string; basis:string;
  status:'draft'|'approved'|'queued'|'sending'|'sent'|'failed';
  suggestions?:Record<number,Suggestion>; overview?:string;
  approvedAt?:number; target?:Target; dispatchAt?:number;
  history:{at:number; event:string; by:string}[];
};
type Desk = {schedule:Schedule; since:number; revision:number; reports:Brief[]};
export type BriefWatch = Watch & {desk?:Desk};
export type Board = Pick<Desk,'schedule'|'revision'> & {
  since?:number;
  generating?:boolean; summaryAvailable?:boolean;
  daily?:{entries:Entry[];overview:string;issue:Issue;partial:boolean;approvedTime:number};
  cards:Pick<Brief,'key'|'status'>[]; selected?:Brief; target?:Target;
};
export const issueKey = (i:Issue) => i.day+' '+i.edition;
const week=7*86400000;
const maxItems=50;
function deskFor(w:BriefWatch) {
  return w.desk ??= {schedule:{...defaultSchedule},since:0,revision:0,reports:[]};
}
export function pruneBriefs(w:BriefWatch,now:number) {
  if(!w.desk) return false;
  const count=w.desk.reports.length;
  w.desk.reports=w.desk.reports.filter(b=>b.issue.end>now-week && b.rows.every(r=>Date.parse(r.at)>now-week));
  return count!==w.desk.reports.length;
}

export function issueRows(w:Watch,i:Issue) {
  const rank=(r:Screened)=>Number(lastChoice(r)==='priority')*8+Number(selectedRow(r))*4+
    Number(!!r.match.urgent)*2+Number(r.match.kind==='candidate');
  return w.rows.filter(r=>{
    const time=Date.parse(r.article.publicationDatetime);
    return isKorea(r.article.sourceCountry) && time>=i.start && time<i.end &&
      (selectedRow(r) || lastChoice(r)==='reset' && r.match.kind!=='exclude');
  }).sort((a,b)=>rank(b)-rank(a) || b.article.publicationDatetime.localeCompare(a.article.publicationDatetime));
}
function record(b:Brief,at:number,event:string,by='') {
  b.history=[...b.history.slice(-19),{event,at,by}];
  b.version++;
}
function capture(w:BriefWatch,issue:Issue,now:number,prior?:Brief) {
  const d=deskFor(w);
  const key=issueKey(issue);
  const candidates=issueRows(w,issue);
  const rows=candidates.slice(0,maxItems).map(r=>({
    ...r,article:{...r.article,snippet:''},
    decisions:r.decisions.slice(-1).map(v=>({...v,reason:'',reviewer:''})),
  }));
  const edits=rows.map(r=>({include:selectedRow(r)||r.match.kind==='candidate',urgent:lastChoice(r)==='priority',summary:''}));
  const b:Brief={key,issue,version:prior?.version??0,created:now,
    partial:!!(w.error || w.trimmed || !w.scan || w.scan.partial || Date.parse(w.scan.at)<issue.end ||
      candidates.length>maxItems || issue.start<now-week),
    rows,edits,status:'draft',reviewer:'',basis:'',history:prior?.history??[]};
  record(b,now,prior?'후보 다시 수집':'초안 생성');
  d.reports=[b,...d.reports.filter(r=>r.key!==key)].sort((a,b)=>b.issue.due-a.issue.due);
  return b;
}
export function dueIssue(w:BriefWatch,now:number) {
  const d=w.desk;
  if(!d?.schedule.enabled || !w.auto) return;
  const i=latestPrepared(d.schedule,now);
  if(i.prepare>=d.since && !d.reports.some(b=>b.key===issueKey(i))) return i;
}
export function captureDue(w:BriefWatch,scanStart:number,now:number) {
  const i=dueIssue(w,scanStart);
  if(i && !w.error && w.scan && Date.parse(w.scan.at)>=i.prepare) return capture(w,i,now);
}
export function briefEntries(b:Brief):Entry[] {
  if(!b.approvedAt || b.status==='draft') return [];
  const result:Entry[]=[];
  for(const [index,r] of b.rows.entries()){
    const edit=b.edits[index];
    if(!edit.include) continue;
    const entry=readEntry(r.article);
    if(!entry) throw Error('출처나 원문 링크를 확인하세요.');
    Object.assign(entry.review,{summary:edit.summary,urgent:edit.urgent,reviewer:b.reviewer,
      basis:b.basis,rights:true,approvedAt:new Date(b.approvedAt).toISOString()});
    const missing=missingFields(entry);
    if(missing.length) throw Error((index+1)+'번 기사의 '+missing.join(', ')+' 항목을 확인하세요.');
    result.push(entry);
  }
  if(!result.length) throw Error('보고서에 넣을 기사를 한 건 이상 선택하세요.');
  return result;
}
function field(v:unknown,limit:number){
  if(typeof v!=='string' || v.length>limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))
    throw Error('입력 내용과 글자 수를 확인하세요.');
  return v.trim();
}
export function briefCommand(w:BriefWatch,q:Record<string,unknown>,now:number,target?:Target):Board {
  const d=deskFor(w);
  const prior=d.reports.find(b=>b.key===q.key);
  let selected=prior;
  if(q.op==='open') {
    selected=prior??d.reports[0];
  } else if(q.op==='settings' || q.op==='create') {
    if(q.revision!==d.revision) throw Error('일정이 변경됐습니다. 새로고침해 주세요.');
    if(q.op==='settings'){
      const s=parseSchedule(q.schedule);
      if(s.enabled && !w.auto) throw Error('프로필 자동 조회를 먼저 켜세요.');
      d.schedule=s; d.since=now; d.revision++;
    }else{
      const i=issueFor(d.schedule,q.day as string,q.edition as Issue['edition']);
      if(i.end>now || i.end<=now-week) throw Error('초안 준비 시각이 지난 최근 7일의 회차만 만들 수 있습니다.');
      if(d.reports.some(b=>b.key===issueKey(i))) throw Error('이미 만든 회차입니다. 새로고침해 주세요.');
      selected=capture(w,i,now);
    }
  } else {
    if(!prior || prior.version!==q.version || q.created!==prior.created) throw Error('보고서가 변경됐거나 만료됐습니다. 새로고침해 주세요.');
    const b={...prior};
    if(q.op==='rebuild' && b.status==='draft'){
      selected=capture(w,b.issue,now,b);
    }else{
      if((q.op==='save'||q.op==='approve') && b.status==='draft'){
        if(!Array.isArray(q.edits)||q.edits.length!==b.rows.length) throw Error('기사 목록을 다시 확인하세요.');
        b.edits=q.edits.map(e=>{
          if(typeof e?.include!=='boolean'||typeof e.urgent!=='boolean') throw Error('기사 선택을 확인하세요.');
          return {include:e.include,urgent:e.urgent,summary:field(e.summary,800)};
        });
        b.overview=field(q.overview??'',3000);
        b.reviewer=field(q.reviewer,50);
        b.basis=field(q.basis,200);
        if(q.op==='approve'){
          if(q.rights!==true) throw Error('원문과 제공 권한을 확인하세요.');
          b.approvedAt=now; b.status='approved';
          briefEntries(b);
        }
        record(b,now,q.op==='approve'?'승인':'초안 저장',b.reviewer);
      }else if(q.op==='revise' && ['approved','queued','failed'].includes(b.status)){
        b.status='draft'; delete b.approvedAt; delete b.target; delete b.dispatchAt;
        record(b,now,'승인 해제 및 수정');
      }else if(q.op==='queue' && (b.status==='approved'||b.status==='failed')){
        if(!b.approvedAt || !target || target.id!==q.targetId || q.confirm!==true || (b.target && b.target.id!==target.id))
          throw Error('등록된 수신처와 발송 동의를 다시 확인하세요.');
        briefEntries(b);
        const early=q.early===true;
        b.status='queued'; b.target=target;
        b.dispatchAt=early?Math.max(b.issue.prepare,b.issue.due-120_000):b.issue.due;
        record(b,now,early?'마감 2분 전부터 전송 예약':'전송 예약');
      }else if(q.op==='cancel' && b.status==='queued'){
        b.status='approved'; delete b.target; delete b.dispatchAt;
        record(b,now,'예약 취소');
      }else throw Error('현재 상태에서는 처리할 수 없습니다.');
      d.reports[d.reports.indexOf(prior)]=b;
      selected=b;
    }
  }
  const sameDay=d.reports.filter(r=>r.issue.day===selected?.issue.day&&r.approvedAt&&r.status!=='draft');
  const am=sameDay.find(r=>r.issue.edition==='조간');
  const pm=sameDay.find(r=>r.issue.edition==='석간');
  // A schedule change can create a gap or overlap. Keep those editions separate.
  const daily=am && pm && am.issue.end===pm.issue.start ? {
    entries:[...briefEntries(am),...briefEntries(pm)],
    overview:[am,pm].filter(r=>r.overview).map(r=>r.issue.edition+'\n'+r.overview).join('\n\n'),
    issue:{...pm.issue,start:am.issue.start},partial:am.partial||pm.partial,
    approvedTime:Math.max(am.approvedAt!,pm.approvedAt!),
  }:undefined;
  return {since:d.since,daily,schedule:d.schedule,revision:d.revision,cards:d.reports.map(({key,status})=>({key,status})),selected,target};
}

// Only reviewed content leaves the desk. A retry of the same approval keeps its idempotency key.
export function prepareDelivery(w:BriefWatch,b:Brief,now:number) {
  if(!b.approvedAt || !b.target || b.status!=='queued' || (b.dispatchAt??b.issue.due)>now) return;
  const items=briefEntries(b).map(({article,review})=>({
    source:article.source, url:article.url, published:article.publicationDatetime,summary:review.summary,urgent:review.urgent,
  }));
  const job={target:b.target.id, id:[w.id,b.issue.due,b.approvedAt].join('-'),
    payload:{issue:b.issue,partial:b.partial,approvedAt:b.approvedAt,...(b.overview?{overview:b.overview}:{}),items}};
  b.status='sending';
  record(b,now,'전송 시작');
  return job;
}
export function finishDelivery(b:Brief,ok:boolean,now:number){
  if(b.status!=='sending') return;
  b.status=ok?'sent':'failed';
  record(b,now,ok?'수신 서버 접수':'전송 결과 미확인');
}
