import { groupForeignStories } from './foreign-stories';
import { kst } from './foreign-monitor';
import { riskSignals, riskTopics, type RiskSignal, type RiskTopic } from './press-risk-topics';
import { csvCell, type Screened, type Watch } from './press-match';

export const riskLabels={
  open:'미검수', assigned:'검토 중', risk_confirmed:'대응 필요', no_risk:'위험 없음', false_positive:'대상 불일치',
};
export type Status=keyof typeof riskLabels;
type Activity={status:Status; reviewer:string; reason:string; at:number; assignee?:string; due?:number; decisionVersion:number};
type Ref={url:string; title:string; publicationDatetime:string; at:string};
type Case=Ref & {history:Activity[]};
export type RiskHit=Case & RiskSignal & {
  profile:string; name:string; source:string; language:string; sourceCountry:string;
  decisionVersion:number; status:Status;
};
export type Criteria={profile:string; category:RiskTopic|''; status:Status|'pending'|'overdue'|''; keyword:string; material:boolean};
export const initialFilter:Criteria={profile:'',category:'',status:'pending',keyword:'',material:false};
type Saved=Criteria & {id:string; name:string};
type Run={at:number; result:'full'|'partial'|'error'};
type Book={cases:Case[]; filters:Saved[]; runs:Run[]};
export type RiskWatch=Watch & {riskBook?:Book};
export type RiskBoard=ReturnType<typeof riskCommand>;
type Cmd=Record<string,unknown>;

const day=86400000;
function book(w:RiskWatch):Book{
  return w.riskBook??={cases:[],filters:[],runs:[]};
}
function ref(r:Screened):Ref{
  const {url,title,publicationDatetime}=r.article;
  return {url,title,publicationDatetime,at:r.at};
}
function same(a:Ref,b:Cmd|Ref){
  return a.url===b.url && a.title===b.title && a.publicationDatetime===b.publicationDatetime && a.at===b.at;
}
export function pruneRisks(w:RiskWatch,now:number){
  if(!w.riskBook)return false;
  const b=w.riskBook;
  const before=b.runs.length+b.cases.length;
  const rows=new Map(w.rows.map(r=>[r.article.url,ref(r)]));
  b.cases=b.cases.filter(c=>same(c,rows.get(c.url)??{}));
  b.runs=b.runs.filter(r=>r.at>now-day);
  return b.runs.length+b.cases.length!==before;
}
export function recordRiskRun(w:RiskWatch,now:number,ok:boolean){
  pruneRisks(w,now);
  const {runs}=book(w);
  runs.push({at:now,result:!ok?'error':w.scan?.partial?'partial':'full'});
  if(runs.length>120)runs.splice(0,runs.length-120);
}
export function pending(h:RiskHit){return h.status==='open'||h.status==='assigned';}
export function overdue(h:RiskHit,now:number){
  return h.status==='assigned' && (h.history.at(-1)?.due??Infinity)<now;
}
function hits(w:RiskWatch):RiskHit[]{
  const records=new Map(w.riskBook?.cases.map(c=>[c.url,c]));
  return w.rows.flatMap(r=>{
    const signal=riskSignals(w,r);
    if(!signal)return [];
    const identity=ref(r);
    const record=records.get(identity.url);
    const history=record && same(identity,record)?record.history:[];
    const last=history.at(-1);
    const decisionVersion=r.decisions.length;
    // An editor's new decision always puts the candidate back into review.
    const status=last && last.decisionVersion===decisionVersion?last.status:'open';
    const {source,sourceCountry,language}=r.article;
    return [{...identity,...signal,source,sourceCountry,language,profile:w.id,name:w.criteria.name,
      history,decisionVersion,status}];
  });
}
export function riskSummary(w:RiskWatch){
  const articles=hits(w);
  return {pending:articles.filter(pending).length,
    dismissed:articles.filter(h=>h.status==='no_risk'||h.status==='false_positive').map(h=>h.url)};
}
function str(value:unknown,max:number){
  if(typeof value!=='string'||!value.trim()||value.length>max)throw Error('입력 내용과 길이를 확인하세요.');
  return value.trim();
}
function review(w:RiskWatch,q:Cmd,now:number){
  const hit=hits(w).find(h=>same(h,q));
  if(!hit||q.version!==hit.history.length||hit.decisionVersion!==q.decisionVersion)
    throw Error('기사 또는 검수 기록이 변경됐습니다. 새로고침 후 다시 확인하세요.');
  if(typeof q.status!=='string'||!Object.hasOwn(riskLabels,q.status)||hit.history.length>=20)
    throw Error('판정 종류를 확인하세요. 기사마다 최대 20회 기록합니다.');
  const event:Activity={status:q.status as Status,at:now,reviewer:str(q.reviewer,50),reason:str(q.reason,300),
    decisionVersion:hit.decisionVersion};
  if(event.status==='assigned'){
    event.assignee=str(q.assignee,50);
    if(q.due!=null){
      if(typeof q.due!=='number'||!Number.isSafeInteger(q.due)||q.due<=now||q.due> Date.parse(hit.at)+7*day)
        throw Error('마감은 현재 시각 이후부터 기사 보관 기한까지 설정하세요.');
      event.due=q.due;
    }
  }
  const b=book(w);
  b.cases=b.cases.filter(c=>c.url!==hit.url);
  const {url,title,at,publicationDatetime}=hit;
  b.cases.push({url,title,at,publicationDatetime,history:[...hit.history,event]});
}
function saveFilter(all:RiskWatch[],saved:Saved[],q:Cmd){
  const name=str(q.name,32);
  const {profile,category,status,keyword,material}=q;
  const owner=profile===''?all[0]:all.find(w=>w.id===profile);
  if(!owner||typeof profile!=='string'||typeof category!=='string'||(category&&!Object.hasOwn(riskTopics,category))||
     typeof status!=='string'||(!['','pending','overdue'].includes(status)&&!Object.hasOwn(riskLabels,status))||
     typeof keyword!=='string'||keyword.length>80||typeof material!=='boolean')
    throw Error('선별 프로필과 검색 조건을 확인하세요.');
  if(saved.length>=10||saved.some(f=>f.name===name))throw Error('다른 이름으로 저장하세요. 최대 10개까지 가능합니다.');
  book(owner).filters.push({id:crypto.randomUUID(),name,profile,keyword:keyword.trim(),material,
    category:category as Criteria['category'],status:status as Criteria['status']});
}
function health(w:RiskWatch,now:number){
  const {scan}=w;
  const runs=(w.riskBook?.runs??[]).filter(r=>r.at>now-day);
  return {id:w.id,name:w.criteria.name,input:w.input,auto:w.auto,at:scan?.at,failed:!!w.error,
    stale:w.auto&&(!scan||now-Date.parse(scan.at)>30*60000),partial:!!scan?.partial,trimmed:!!w.trimmed,
    running:!!w.running,retained:w.rows.length,total:scan?.feeds.length??0,ok:scan?.feeds.filter(f=>f.status==='ok').length??0,
    runs:runs.length,full:runs.filter(r=>r.result==='full').length,partialRuns:runs.filter(r=>r.result==='partial').length,
    errors:runs.filter(r=>r.result==='error').length};
}
export function riskCommand(all:RiskWatch[],q:Cmd,now:number){
  const saved=()=>all.flatMap(w=>w.riskBook?.filters??[]);
  if(q.op==='review'){
    const w=all.find(w=>w.id===q.profile);
    if(!w)throw Error('선별 프로필을 확인하세요.');
    review(w,q,now);
  }else if(q.op==='saveFilter')saveFilter(all,saved(),q);
  else if(q.op==='removeFilter'){
    const owner=all.find(w=>w.riskBook?.filters.some(f=>f.id===q.id));
    if(!owner?.riskBook)throw Error('저장된 조건을 확인하세요.');
    owner.riskBook.filters=owner.riskBook.filters.filter(f=>f.id!==q.id);
  }else if(q.op!=='open')throw Error('지원하지 않는 검수 요청입니다.');
  return {now,profiles:all.map(w=>health(w,now)),filters:saved(),items:all.flatMap(hits)};
}
export function riskGroups(board:RiskBoard,filter:Criteria){
  const {profile,category,status,material}=filter;
  const text=filter.keyword.trim().toLowerCase();
  const selected=board.items.filter(h=>(!profile||profile===h.profile)&&(!category||category===h.category)&&
    (!material||h.material)&&(!status||(status==='pending'?pending(h):status==='overdue'?overdue(h,board.now):h.status===status))&&
    [h.title,h.source,h.sourceCountry,h.history.at(-1)?.assignee??''].some(s=>s.toLowerCase().includes(text)));
  const weight={high:3,normal:2,low:1};
  const rank=(h:RiskHit)=>weight[h.priority]+(overdue(h,board.now)?4:0);
  const sort=(a:RiskHit,b:RiskHit)=>rank(b)-rank(a)||b.publicationDatetime.localeCompare(a.publicationDatetime);
  return board.profiles.flatMap(p=>groupForeignStories(selected.filter(h=>h.profile===p.id)).map(g=>g.members.sort(sort)))
    .sort((a,b)=>sort(a[0],b[0]));
}
export function publishedKst(h:RiskHit){
  const at=Date.parse(h.publicationDatetime);
  return Number.isFinite(at)?kst(at):'발행 시각 미확인';
}
export function riskCsv(items:RiskHit[],demo:boolean){
  const rows=[['자료','프로필','발행(KST)','매체','국가','기사 제목','링크','분류','중요 단서','판정','기록 수','최근 검수(KST)'],
    ...items.map(h=>[demo?'가상':'선별 결과',h.name,publishedKst(h),h.source,h.sourceCountry,h.title,h.url,
      riskTopics[h.category],h.material?'있음':'없음',riskLabels[h.status],String(h.history.length),h.history.length?kst(h.history.at(-1)!.at):''])];
  return '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n');
}
