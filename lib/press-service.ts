import { staffLibraryFor, type StaffLibrary } from './press-staff';
import { periodView, recordsFor, startPeriod } from './press-periods';
import { accessFor, canPerform, changesPressData, pressOperation, type PressAccess } from './press-access';
import { readEvents, updateEvents } from './press-audit';
import { pressRequestBytes, plateRequestBytes, pressRowLimit } from './press-limits';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { fetchDomesticFeeds, domesticWindow } from './domestic-rss';
import { isDomesticInput } from './domestic-profile';
import { collectForeignRss } from './foreign-rss';
import { isKorea, readEntry, type Article } from './foreign-monitor';
import { readNewsArticlesForApi } from './news-api-store';
import { briefCommand, captureDue, dueIssue, finishDelivery, prepareDelivery, pruneBriefs, type BriefWatch, type Brief, type Board } from './press-briefing';
import { afterFailure, normalScanInterval, shouldScan, type ScheduledWatch } from './press-recovery';
import { deliveryTarget } from './press-delivery';
import { dispatchBrief, publication } from './press-publication';
import { preparePlates, readPlates, removePlates, collectOrphans } from './press-plates';
import { canSummarize, parseSummaryRequest, startSummary, summarizing, type SummaryRequest } from './press-summary';
import { pruneTrend, trendView, updateTrend, type TrendWatch } from './press-trends';
import { acceptable, articleKey, collectStudy, createStudy, decideStudy, pruneStudies, queries, studiesFor,
  useTitle, type AnalysisBoard, type Study, type StudyWatch } from './press-analysis';
import { pruneRisks, recordRiskRun, riskCommand, riskSummary, type RiskWatch } from './press-risk';
import { expireEvidence, lookupEvidence, observe } from './press-observation';
import { embed } from './press-vectors';
import { choices, semanticInput, parseCriteria, scoreRows, screeningTexts, type Choice, type Screened, type Watch } from './press-match';

type StoredWatch = ScheduledWatch & TrendWatch & StudyWatch & RiskWatch;
type Policy = {
  staffLibrary?:StaffLibrary;
  pressAccess?:PressAccess;
  tokenHash:string; roles:Set<'read'|'admin'>; tenant:string|null; maxLimit:number;
  allowedCountries?:string[]; allowedSources?:string[]; allowedLanguages?:string[]; allowedSections?:string[];
};
const delay=normalScanInterval;
const retention=7*86400000;

const watchers=new Map<string,Promise<void>>();
const analyzing=new Set<string>();
const folder=()=>resolve(process.env.WPR_STATE_DIR || '.wpr-state','press-monitor');
function fingerprint(p:Policy) {
  return createHash('sha256').update(JSON.stringify([p.tokenHash,p.tenant,[...p.roles].sort(),
    p.allowedCountries,p.allowedLanguages,p.allowedSections,p.allowedSources,p.maxLimit])).digest('hex');
}
export function rssAllowed(p:Policy) {
  return p.roles.has('admin') && ![p.allowedCountries,p.allowedSources,p.allowedLanguages,p.allowedSections].some(a=>a?.length);
}
function path(p:Policy){return resolve(folder(),fingerprint(p)+'.json');}
const eventPath=(p:Policy)=>resolve(folder(),fingerprint(p)+'.events');
const plateDir=(p:Policy)=>resolve(folder(),fingerprint(p)+'.plates');
function evidencePath(p:Policy,w:Watch){
  return resolve(folder(),fingerprint(p)+'.'+createHash('sha256').update(w.id).digest('hex')+'.observations');
}
function measure(p:Policy,w:StoredWatch,rows:Screened[]|null){
  try{return observe(evidencePath(p,w),w,rows,Date.now());}
  catch{console.error('[press-monitor] cannot record screening evidence');}
}
function save(p:Policy, watches:Watch[]){
  mkdirSync(folder(),{recursive:true,mode:0o700});
  const filename=path(p);
  const tmp=filename+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,JSON.stringify(watches),{mode:0o600,flag:'wx'});
  renameSync(tmp,filename);
}
function load(p:Policy):StoredWatch[] {
  let watches:StoredWatch[];
  try { watches=JSON.parse(readFileSync(path(p),'utf8')); }
  catch(err){if ((err as NodeJS.ErrnoException).code==='ENOENT') return []; throw err;}
  const expired=[];
  let pruned=pruneStudies(watches,Date.now());
  for(const w of watches){
    const prior=w.desk?.reports??[];
    if(pruneBriefs(w,Date.now())){
      pruned=true;
      for(const b of prior)if(b.plates&&!w.desk?.reports.includes(b))expired.push(b.plates);
    }
    if(pruneTrend(w,Date.now())) pruned=true;
    const before=w.rows.length;
    w.rows=w.rows.filter(row=>Date.parse(row.at)>=Date.now()-retention);
    if(pruneRisks(w,Date.now()))pruned=true;
    if(w.rows.length!==before){w.trimmed=true; pruned=true;}
  }
  if(pruned)save(p,watches);
  for(const ref of expired)removePlates(plateDir(p),ref);
  return watches;
}
export function visibleWatches(all:StoredWatch[],scope:string|null) {
  if(scope!=='kr' && scope!=='world') return all;
  return all.filter(w=>isDomesticInput(w.input)===(scope==='kr'));
}
function view(p:Policy, id:string,scope:string|null){
  const watches=visibleWatches(load(p),scope);
  const selected=watches.find(w=>w.id===id) || watches[0];
  return {
    access:accessFor(p),rss:rssAllowed(p),
    trends:scope==='kr'?watches.map(w=>trendView(w,Date.now())):undefined,
    list:watches.map(w=>({id:w.id,name:w.criteria.name,auto:w.auto,input:w.input,running:watchers.has(w.id),error:w.error})),
    watch:selected?{...selected,desk:undefined,trend:undefined,studies:undefined,periods:undefined,riskBook:undefined,riskSummary:riskSummary(selected),running:watchers.has(selected.id)}:null,
  };
}
let rssCache:{at:number; pending:ReturnType<typeof collectForeignRss>}|undefined;
let domesticCache:{at:number;pending:ReturnType<typeof fetchDomesticFeeds>}|undefined;
async function source(p:Policy,w:BriefWatch){
  if(w.input==='kr') {
    if(!rssAllowed(p)) throw Error('국내 매체 접근 범위를 확인하세요.');
    const issue=dueIssue(w,Date.now());
    const cutoff=issue?Math.max(issue.prepare,w.desk!.since):0;
    if(!domesticCache || domesticCache.at<cutoff || Date.now()-domesticCache.at>5*60_000){
      const pending=fetchDomesticFeeds();
      domesticCache={at:Date.now(),pending};
      // A failed/shared promise must not poison the next retry for five minutes.
      const invalidate=()=>{if(domesticCache?.pending===pending)domesticCache=undefined;};
      void pending.then(rows=>{if(!rows.some(r=>r.items.length))invalidate();},invalidate);
    }
    const {items,feeds}=domesticWindow(await domesticCache.pending,w.scan?.feeds);
    if(!items.length) throw Error('국내 수집 실패');
    return {items,feeds,partial:feeds.some(f=>f.status!=='ok'||f.gap||f.overflow>0)};
  }
  if(w.input==='rss') {
    if(!rssAllowed(p)) throw Error('RSS 접근 범위를 확인하세요.');
    if(!rssCache || Date.now()-rssCache.at>5*60_000) rssCache={at:Date.now(),pending:collectForeignRss()};
    const {items,feeds}=await rssCache.pending;
    if(!items.length) throw Error('RSS 수집 실패');
    return {items, feeds, partial:feeds.some(f=>f.status!=='ok')};
  }
  const result=await readNewsArticlesForApi({
    monitorView:true,
    domesticPublishersOnly:w.input==='kr-news',
    sourceNames:p.allowedSources, countries:p.allowedCountries, sections:p.allowedSections,
    languages:p.allowedLanguages, hours:24, limit:Math.min(p.maxLimit,200),
  });
  if(result.storage!=='postgres') throw Error('DB 조회 실패');
  return {items:result.items, feeds:[], partial:!!result.hasMore};
}

// Keep title, link and scope metadata only. The snippet is used in memory for the current scoring pass.
export function retainRows(fresh:Screened[],prior:Screened[],reviewed=new Set<string>()){
  const existing=new Map(prior.map(r=>[r.article.url,r]));
  const incoming=new Map(fresh.map(r=>[r.article.url,r.article]));
  const unchanged=(a:Article,b:Article)=>a.title===b.title && a.publicationDatetime===b.publicationDatetime;
  const decisions=prior.filter(r=>{
    const next=incoming.get(r.article.url);
    return (r.decisions.length||reviewed.has(r.article.url)) && (!next||unchanged(next,r.article));
  });
  const fixed=new Set(decisions.map(r=>r.article.url));
  const newItems=fresh.filter(r=>!fixed.has(r.article.url)).map(r=>{
    const old=existing.get(r.article.url);
    const at=old&&unchanged(r.article,old.article)?old.at:r.at;
    return {...r,at,article:{...r.article,snippet:''}};
  });
  const latest=new Set(newItems.map(r=>r.article.url));
  const candidates=newItems.filter(r=>r.match.kind!=='exclude')
    .sort((a,b)=>Number(!!b.match.urgent)-Number(!!a.match.urgent) ||
      Number(!!b.match.hit)-Number(!!a.match.hit) || b.article.publicationDatetime.localeCompare(a.article.publicationDatetime));
  // Keep a small rotating sample of negatives for omission review.
  const sampling=newItems.filter(r=>r.match.kind==='exclude');
  const sample=sampling.length ? Array.from({length:Math.min(sampling.length,5)},(_,i)=>
    sampling[(Math.floor(Date.now()/delay)+i)%sampling.length]) : [];
  const old=prior.filter(r=>!fixed.has(r.article.url)&&!latest.has(r.article.url)&&r.match.kind!=='exclude');
  const rows=[...decisions,...candidates,...old,...sample];
  return { rows:rows.slice(0,pressRowLimit), trimmed:rows.length>pressRowLimit };
}
async function run(p:Policy,w:StoredWatch) {
  const at=new Date().toISOString();
  let message=w.input==='kr'?'국내 매체 조회 실패. 기존 결과를 유지합니다.':w.input!=='rss'?'기사 DB 조회 실패. 기존 결과를 유지합니다.':'RSS 조회 실패. 기존 결과를 유지합니다.';
  try {
    const data=await source(p,w);
    const articles=new Map<string,Article>();
    for(const item of data.items) {
      const parsed=readEntry(item);
      if (parsed && (!isDomesticInput(w.input)||isKorea(parsed.article.sourceCountry))) articles.set(parsed.article.url,parsed.article);
    }
    const batch=[...articles.values()];
    message='의미 모델 연결 실패. 기존 결과를 유지합니다.';
    const studies=studiesFor(load(p)).filter(s=>s.profiles.includes(w.id));
    const texts=screeningTexts(w.criteria,batch,w.rows);
    if(studies.length)texts.push(...studies.flatMap(queries),...batch.filter(a=>semanticInput(a)&&a.title.length<=1000).map(a=>a.title));
    const {vectors,model}=batch.some(semanticInput)?await embed(texts):{vectors:new Map(),model:'keyword-only'};
    const fresh=scoreRows(w.criteria,batch,vectors,model,w.rows,at);
    const matched=fresh.filter(r=>r.match.kind!=='exclude').length;
    // Re-read after async work to avoid overwriting decisions or restoring removed profiles.
    const all=load(p);
    const current=all.find(other=>other.id===w.id);
    if(!current) return;
    const previous=current.rows;
    const next=retainRows(fresh,previous,new Set(current.riskBook?.cases.map(c=>c.url)));
    current.rows=next.rows;
    current.trimmed=next.trimmed||current.trimmed;
    current.scan={at,model,input:batch.length,matched,excluded:batch.length-matched,
      feeds:data.feeds,partial:data.partial||batch.length<data.items.length};
    current.lastAttempt=at;
    delete current.error;
    delete current.recovery;
    recordRiskRun(current,Date.now(),true);
    if(studies.length){
      const suppressed=new Set(previous.filter(r=>!acceptable(r)).map(articleKey));
      const permitted=fresh.filter(r=>!suppressed.has(articleKey(r)));
      for(const s of studiesFor(all)){
        if(!studies.some(old=>old.id===s.id))continue;
        if(current.scan.partial && s.profiles.includes(w.id)){
          const report=recordsFor(all).find(r=>r.id===s.id);
          if(report)report.partial=true;
        }
        collectStudy(s,current,permitted,vectors,Date.now(),Date.parse(at));
        if(model!=='keyword-only')s.model=model;
      }
    }
    updateTrend(current,Date.now(),previous);
    const draft=captureDue(current,Date.parse(at),Date.now());
    current.scan.fresh=measure(p,current,fresh);
    save(p,all);
    if(draft) suggest(p,current.id,draft,{includedOnly:true});
  } catch {
    const all=load(p);
    const current=all.find(other=>other.id===w.id);
    if(current){
      current.lastAttempt=at;
      current.error=message;
      current.recovery=afterFailure(current,Date.parse(at),Date.now());
      recordRiskRun(current,Date.now(),false);
      save(p,all);
      measure(p,current,null);
    }
  }
}
function suggest(p:Policy,id:string,b:Brief,request:SummaryRequest={}){
  if(!canSummarize())return false;
  return startSummary(id,b,request,(index,value)=>{
    // Never replace an operator edit, recreate a deleted profile or attach a late result to a rebuilt issue.
    const all=load(p);
    const live=all.find(w=>w.id===id)?.desk?.reports.find(r=>r.key===b.key);
    if(!live || live.created!==b.created || live.status!=='draft' ||
      live.rows[index]?.article.url!==b.rows[index].article.url) return false;
    const suggestions=live.suggestions??={};
    suggestions[index]=value;
    save(p,all);
    return true;
  });
}
function begin(p:Policy,w:StoredWatch) {
  if(watchers.has(w.id)) return;
  const task=run(p,w).catch(()=>console.error('[press-monitor] failed to persist scan')).finally(()=>watchers.delete(w.id));
  watchers.set(w.id,task);
}
function dispatch(p:Policy,w:BriefWatch,all:StoredWatch[],now:number) {
  for(const b of w.desk?.reports??[]){
    // A crash or timeout leaves the outcome unknown. Never retry without explicit confirmation.
    if(b.status==='sending' && now-(b.history.at(-1)?.at??0)>120_000){
      finishDelivery(b,false,now);
      save(p,all);
      continue;
    }
    const job=prepareDelivery(w,b,now);
    if(!job) continue;
    save(p,all);
    const stillCurrent=()=>{
      const live=load(p).find(x=>x.id===w.id)?.desk?.reports.find(x=>x.key===b.key);
      return live?.status==='sending' && live.version===b.version && live.approvedAt===b.approvedAt &&
        Date.now()-now<90_000;
    };
    void dispatchBrief(w,b,plateDir(p),p.tokenHash,job,stillCurrent).then(result=>{
      const fresh=load(p);
      const current=fresh.find(x=>x.id===w.id)?.desk?.reports.find(x=>x.key===b.key);
      if(!current || current.version!==b.version || current.approvedAt!==b.approvedAt) return;
      finishDelivery(current,result.ok,result.at,result.status,result.files);
      save(p,fresh);
    }).catch(()=>console.error('[press-monitor] cannot persist delivery result'));
  }
}
export function startMonitoring(policies:Policy[]) {
  let nextCleanup=0;
  const tick=()=>{
    const cleanup=Date.now()>=nextCleanup;
    if(cleanup) nextCleanup=Date.now()+3600000;
    for(const p of policies) {
      if(!p.roles.has('read')) continue;
      try {
        const all=load(p);
        const now=Date.now();
        if(cleanup){
          collectOrphans(plateDir(p),all);
          try{updateEvents(eventPath(p),now);}catch{console.error('[press-monitor] cannot expire account history');}
        }
        for(const w of all) {
          if(cleanup){
            try{expireEvidence(evidencePath(p,w),now);}
            catch{console.error('[press-monitor] cannot expire screening evidence');}
          }
          try{
            const access=accessFor(p);
            if(access==='manager' && w.desk && isDomesticInput(w.input) && (w.input!=='kr'||rssAllowed(p))) dispatch(p,w,all,now);
            if(access!=='viewer' && shouldScan(w,now)) begin(p,w);
          }catch{console.error('[press-monitor] cannot process scheduled profile');}
        }
      } catch { console.error('[press-monitor] cannot read profile settings'); }
    }
  };
  tick();
  setInterval(tick,60_000).unref();
}
class BadRequest extends Error {}

// Do the initial look-back in the background. Scan results can arrive while embedding is pending.
async function seedAnalysis(p:Policy,study:Study,watches:StoredWatch[]){
  analyzing.add(study.id);
  try {
    const texts=watches.filter(w=>study.profiles.includes(w.id)).flatMap(w=>
      w.rows.filter(r=>acceptable(r)&&useTitle(r)&&r.article.title.length<=1000).map(r=>r.article.title));
    const data=await embed([...queries(study),...texts]).catch(()=>undefined);
    const all=load(p);
    const live=studiesFor(all).find(s=>s.id===study.id);
    if(!live)return;
    for(const w of all)if(live.profiles.includes(w.id))
      collectStudy(live,w,w.rows,data?.vectors??new Map(),Date.now());
    if(data)live.model=data.model;
    live.fallback=!data;
    save(p,all);
  }finally{analyzing.delete(study.id);}
}
function analysisRequest(p:Policy,q:Record<string,unknown>,all:StoredWatch[]):AnalysisBoard{
  const now=Date.now();
  const watches=all.filter(w=>!['rss','kr'].includes(w.input)||rssAllowed(p));
  const ids=watches.map(w=>w.id);
  const readable=()=>studiesFor(watches).filter(s=>s.profiles.every(id=>ids.includes(id)));
  const existing=readable();
  const records=()=>recordsFor(watches).filter(r=>r.profiles.every(id=>ids.includes(id)));
  if(q.op==='create'){
    if(existing.length>=12)throw new BadRequest('분석은 최대 12개입니다. 종료한 분석을 먼저 삭제하세요.');
    let study;
    try{study=createStudy(q,ids,now,randomUUID());}catch(e){throw new BadRequest((e as Error).message);}
    const owner=watches.find(w=>w.id===study.profiles[0])!;
    (owner.studies??=[]).push(study);
    save(p,all);
    void seedAnalysis(p,study,watches).catch(()=>console.error('[press-monitor] cannot initialize analysis'));
  }else if(q.op==='forget'){
    const record=records().find(r=>r.id===q.id&&r.enabled===q.enabled);
    if(!record)throw new BadRequest('정기 집계 목록을 새로고침하세요.');
    const owner=watches.find(w=>w.id===record.profiles[0])!;
    owner.periods=owner.periods!.filter(r=>r!==record);
    save(p,all);
  }else if(q.op!=='open'){
    const study=existing.find(s=>s.id===q.id);
    if(!study)throw new BadRequest('분석을 다시 선택하세요.');
    if(q.op==='track'){
      if(q.revision!==study.revision)throw new BadRequest('검수 내역을 새로고침하세요.');
      if(records().some(r=>r.id===study.id))throw new BadRequest('이미 정기 집계에 포함한 분석입니다.');
      if(recordsFor(all).length>=1200)throw new BadRequest('집계 한도에 도달했습니다. 이전 집계를 내보내고 정리하세요.');
      const owner=watches.find(w=>w.id===study.profiles[0])!;
      const record=startPeriod(study,now);
      record.partial||=watches.some(w=>study.profiles.includes(w.id)&&!!(w.trimmed||w.error||w.scan?.partial));
      (owner.periods??=[]).push(record);
      save(p,all);
    }else if(q.op==='decide'){
      try{decideStudy(study,q,now);}catch(e){throw new BadRequest((e as Error).message);}
      save(p,all);
    }else if(q.op==='remove'){
      if(q.revision!==study.revision)throw new BadRequest('다른 검수 내역이 있습니다. 새로고침해 주세요.');
      const owner=watches.find(w=>w.id===study.profiles[0])!;
      owner.studies=owner.studies!.filter(s=>s.id!==study.id);
      if(owner.periods)owner.periods=owner.periods.filter(r=>r.id!==study.id);
      save(p,all);
    }else if(q.op==='scan'){
      const available=watches.filter(w=>study.profiles.includes(w.id)&&!watchers.has(w.id)&&
        (!w.lastAttempt||now-Date.parse(w.lastAttempt)>=30000));
      if(!available.length)throw new BadRequest('이미 조회 중이거나 직전 조회 후 30초가 지나지 않았습니다.');
      for(const w of available)begin(p,w);
    }else throw new BadRequest('지원하지 않는 분석 요청입니다.');
  }
  const studies=readable();
  return {now,access:accessFor(p),studies,periods:records().map(r=>periodView(r,studies.find(s=>s.id===r.id))),pending:studies.filter(s=>analyzing.has(s.id)).map(s=>s.id),
    profiles:watches.map(w=>({id:w.id,name:w.criteria.name,input:w.input,auto:w.auto,
      at:w.scan?.at,retained:w.rows.length,trimmed:w.trimmed,running:watchers.has(w.id),
      failed:!!w.error,partial:!!w.scan?.partial}))};
}
function riskRequest(p:Policy,q:Record<string,unknown>){
  const all=load(p);
  const watches=all.filter(w=>!['rss','kr'].includes(w.input)||rssAllowed(p));
  let board;
  try{board=riskCommand(watches,q,Date.now());}catch(e){throw new BadRequest((e as Error).message);}
  if(q.op!=='open')save(p,all);
  for(const profile of board.profiles)profile.running=watchers.has(profile.id);
  return {status:200,body:board};
}
async function readCommand(req:IncomingMessage,allowPlates=false){
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) throw new BadRequest('JSON 요청이 필요합니다.');
  const parts:Buffer[]=[];
  let size=0;
  for await(const part of req) {
    size+=part.length;
    if(size>(allowPlates?plateRequestBytes:pressRequestBytes)) throw new BadRequest('요청이 너무 큽니다.');
    parts.push(part);
  }
  let body;
  try {
    body=JSON.parse(Buffer.concat(parts).toString('utf8'));
    if(!body||typeof body!=='object') throw Error();
  }catch{throw new BadRequest('요청 형식을 확인하세요.');}
  if(size>pressRequestBytes && !(body.action==='brief'&&body.op==='attach'))
    throw new BadRequest('요청이 너무 큽니다.');
  return body;
}
export async function pressRequest(req:IncomingMessage,p:Policy,url:URL,peers:Policy[]=[]) {
  const access=accessFor(p);
  const scope=url.searchParams.get('scope');
  const denied={status:403,body:{message:'이 계정에는 해당 업무 권한이 없습니다.'}};
  if(!p.roles.has('read'))return denied;
  let operation='';
  try{
    if(scope==='audit'){
      if(req.method!=='GET'||access!=='manager')return denied;
      return {status:200,body:{events:readEvents(eventPath(p),Date.now())}};
    }
    if(req.method!=='GET'&&req.method!=='POST')return {status:405,body:{message:'요청 방식을 확인하세요.'}};
    const q=req.method==='POST'?await readCommand(req,scope==='kr'):{};
    if(req.method==='POST')operation=pressOperation(q);
    const result=operation==='invalid'?{status:400,body:{message:'지원하지 않는 요청입니다.'}}:
      operation && !canPerform(access,operation)?denied:await handlePressRequest(req,p,url,q,peers);
    if(operation && (changesPressData(operation)||result.status>=400)){
      try{updateEvents(eventPath(p),Date.now(),{operation,access,status:result.status});}
      catch{console.error('[press-monitor] cannot record account history');}
    }
    return result;
  }catch(e){
    if(e instanceof BadRequest)return {status:400,body:{message:e.message}};
    return {status:500,body:{message:'프로필 저장소를 확인하세요.'}};
  }
}
async function handlePressRequest(req:IncomingMessage,p:Policy,url:URL,q:Awaited<ReturnType<typeof readCommand>>,peers:Policy[]) {
  try {
    const scope=url.searchParams.get('scope');
    if(scope==='quality'){
      const watches=load(p).filter(w=>!['rss','kr'].includes(w.input)||rssAllowed(p));
      if(req.method==='GET')return {status:200,body:{profiles:watches.map(w=>({id:w.id,name:w.criteria.name,input:w.input}))}};
      const command=q;
      const watch=watches.find(w=>w.id===command.id);
      if(!watch||command.action!=='quality')throw new BadRequest('검증할 프로필을 다시 선택하세요.');
      try{return {status:200,body:lookupEvidence(evidencePath(p,watch),watch,command.keys,Date.now(),command.cadenceDay)};}
      catch{throw new BadRequest('수집 기록 또는 정답표 식별값을 확인하세요. 운영 대조는 최대 5,000건입니다.');}
    }
    if(req.method==='GET' && scope==='risk')return riskRequest(p,{op:'open'});
    if(req.method==='GET' && scope==='analysis')
      return {status:200,body:analysisRequest(p,{op:'open'},load(p))};
    if(req.method==='GET' && scope==='kr' && url.searchParams.get('coverage')==='1') {
      // Only return observation metadata from this operator's own completed scans.
      const profiles=rssAllowed(p)?load(p).filter(w=>w.input==='kr'):[];
      const scan=profiles.flatMap(w=>w.scan?[w.scan]:[]).sort((a,b)=>b.at.localeCompare(a.at))[0];
      const failed=profiles.some(w=>w.error && w.lastAttempt && (!scan||w.lastAttempt>=scan.at));
      return {status:200,body:{observation:scan?{at:scan.at,feeds:scan.feeds}:null,failed}};
    }
    if(req.method==='GET') return {status:200,body:view(p,url.searchParams.get('id')||'',scope)};
    if(scope==='risk'||q.action==='risk'){
      if(q.action!=='risk'||scope!=='risk')throw new BadRequest('위험 검수 범위를 확인하세요.');
      return riskRequest(p,q);
    }
    if(q.action==='analysis'||scope==='analysis'){
      if(q.action!=='analysis'||scope!=='analysis')throw new BadRequest('분석 범위를 확인하세요.');
      return {status:200,body:analysisRequest(p,q,load(p))};
    }
    if(q.action==='screen') {
      let criteria;
      try {criteria=parseCriteria(q.criteria);}catch(e){throw new BadRequest((e as Error).message);}
      if(!Array.isArray(q.titles)||!q.titles.length||q.titles.length>100||
        q.titles.some((t:unknown)=>typeof t!=='string'||!t.trim()||t.length>1000))
        throw new BadRequest('제목은 최대 100건, 건당 1,000자까지 가능합니다.');
      const batch:Article[]=q.titles.map((title:string)=>({
        title,snippet:'',source:'',sourceCountry:'',country:'',url:'',publicationDatetime:'',language:''
      }));
      try {
        const {vectors,model}=await embed(screeningTexts(criteria,batch,[]));
        const at=new Date().toISOString();
        const matches=scoreRows(criteria,batch,vectors,model,[],at).map(row=>row.match);
        return {status:200,body:{matches,model,at}};
      } catch {return {status:503,body:{message:'제목 분석 실패. 의미 모델 연결을 확인하세요.'}};}
    }
    if(q.action==='library' && scope==='kr'){
      const staff=staffLibraryFor(p,peers);
      if(p.staffLibrary&&!staff)throw new BadRequest('직원 서가의 기관과 계정 범위를 확인하세요.');
      const owner=staff?.owner??p;
      const audience=staff?createHash('sha256').update(JSON.stringify([owner.tenant,staff.group])).digest('hex'):undefined;
      const all=load(owner);
      const posted=(b:Brief)=>audience&&b.staffPost?.audience===audience?b.staffPost.at:undefined;
      const issues=visibleWatches(all,scope).filter(w=>w.input!=='kr'||rssAllowed(owner)).flatMap(w=>
        (w.desk?.reports??[]).filter(b=>b.publishedAt&&b.approvedAt&&b.status!=='draft'&&
          (staff?.mode!=='reader'||posted(b))).map(b=>({w,b})));
      const listing=()=>({status:200,body:{access:accessFor(p),staffMode:staff?.mode,books:issues.map(({w,b})=>({
        id:w.id,name:w.criteria.name,key:b.key,due:b.issue.due,publishedAt:b.publishedAt!,staffAt:posted(b),
        approvedAt:b.approvedAt,revision:b.corrections?.length??0,partial:b.partial,
        articles:b.edits.filter(e=>e.include).length,clips:b.plates?.count??0,
      })).sort((a,b)=>b.publishedAt-a.publishedAt)}});
      if(q.op==='list')return listing();
      const item=issues.find(({w,b})=>w.id===q.id&&b.key===q.key&&b.publishedAt===q.publishedAt&&b.approvedAt===q.approvedAt);
      if(!item)throw new BadRequest('서가에 등록된 판을 다시 선택하세요.');
      const {w,b}=item;
      if(q.op==='read'){
        if(staff?.mode==='reader'&&q.staffAt!==posted(b))throw new BadRequest('게시 상태가 바뀌었습니다. 목록을 새로고침하세요.');
        return {status:200,body:publication(w,b,plateDir(owner))};
      }
      if(staff?.mode!=='manager'||!audience||q.staffAt!==posted(b))
        throw new BadRequest('직원 서가 권한과 게시 상태를 다시 확인하세요.');
      if(q.op==='post'&&!posted(b)&&q.rights===true){
        // Verify the current approved files before making this edition visible.
        publication(w,b,plateDir(owner));
        b.staffPost={at:Date.now(),audience};
      }else if(q.op==='unpost'&&posted(b))delete b.staffPost;
      else throw new BadRequest('직원 열람 허용 범위와 등록 상태를 확인하세요.');
      save(owner,all);
      return listing();
    }
    const all=load(p);
    let current=visibleWatches(all,scope).find(w=>w.id===q.id);
    if(q.action==='brief') {
      if(!current || scope!=='kr' || !isDomesticInput(current.input) || (current.input==='kr' && !rssAllowed(p)))
        throw new BadRequest('국내 프로필을 다시 선택하세요.');
      let body:Board;
      const prior=current.desk?.reports.find(b=>b.key===q.key);
      if(q.op==='plates'){
        if(!prior?.plates || prior.plates.id!==q.plateId || prior.created!==q.created)
          throw new BadRequest('회차와 편집본을 다시 확인하세요.');
        return {status:200,body:{clips:readPlates(plateDir(p),prior.plates)}};
      }
      let bundle:ReturnType<typeof preparePlates>|undefined;
      const manual=q.op==='summarize';
      const op=manual?'open':q.op;
      try {
        if(op==='attach')bundle=preparePlates(q.project);
        body=briefCommand(current,{...q,op},Date.now(),deliveryTarget(current.id,p.tokenHash),bundle?.ref);
        if(body.selected && (op==='approve'||op==='publish'||op==='queue'))
          publication(current,body.selected,plateDir(p));
        if(manual){
          if(!body.selected || q.key!==body.selected.key) throw Error('초안을 먼저 선택하세요.');
          const request=parseSummaryRequest(body.selected,q);
          if(!suggest(p,current.id,body.selected,request)) throw Error('요약 중이거나 처리할 기사가 없습니다. 모델 상태를 확인하세요.');
        }
      }catch(e){throw new BadRequest((e as Error).message);}
      if((op==='settings' && body.revision!==q.revision) || op==='create')delete current.recovery;
      if(op!=='open'){
        bundle?.store(plateDir(p));
        try{save(p,all);}
        catch(err){
          if(bundle)removePlates(plateDir(p),bundle.ref);
          throw err;
        }
        if(prior?.plates && (op==='attach'||op==='detach'))removePlates(plateDir(p),prior.plates);
      }
      if(body.selected && (op==='create'||op==='rebuild')) suggest(p,current.id,body.selected,{includedOnly:true});
      if(op==='settings' && body.revision!==q.revision && dueIssue(current,Date.now())) begin(p,current);
      if(current.recovery?.next && current.auto && current.desk?.schedule.enabled)body.retryAt=current.recovery.next;
      body.access=accessFor(p);
      body.generating=!!body.selected && summarizing(current.id,body.selected);
      body.summaryAvailable=canSummarize();
      return {status:200,body};
    }
    let scan=false;
    if(q.action==='create'){
      if(all.length>=10) throw new BadRequest('프로필은 최대 10개입니다.');
      let criteria;
      try {criteria=parseCriteria(q.criteria);}catch(e){throw new BadRequest((e as Error).message);}
      if(!['news','kr-news'].includes(q.input) && !(['rss','kr'].includes(q.input)&&rssAllowed(p)))
        throw new BadRequest('사용할 수 없는 자료입니다.');
      const domestic=isDomesticInput(q.input);
      if((scope==='kr'&&!domestic)||(scope==='world'&&domestic))
        throw new BadRequest('모니터링 범위를 확인하세요.');
      if(domestic) criteria.context??=[];
      else delete criteria.context;
      if(all.some(w=>w.criteria.name===criteria.name)) throw new BadRequest('이미 등록된 이름입니다.');
      current={id:randomUUID(),criteria,input:q.input,auto:q.auto===true,revision:1,rows:[]};
      all.unshift(current);scan=true;
    }else{
      if(!current) throw new BadRequest('프로필을 다시 선택하세요.');
      if(q.action==='remove'){
        rmSync(evidencePath(p,current),{force:true});
        all.splice(all.indexOf(current),1);
        const shared=current.riskBook?.filters.filter(f=>!f.profile);
        if(all[0]&&shared?.length){
          const dest=all[0].riskBook??={filters:[],runs:[],cases:[]};
          dest.filters.push(...shared);
        }
        pruneStudies(all,Date.now());
      }else if(q.action==='criteria'){
        if(q.version!==current.revision||watchers.has(current.id))throw new BadRequest('조회가 끝나면 새로고침하고 다시 저장하세요.');
        if(current.lastAttempt&&Date.now()-Date.parse(current.lastAttempt)<30000)
          throw new BadRequest('직전 조회 후 30초가 지나면 저장할 수 있습니다.');
        let criteria;
        try{criteria=parseCriteria(q.criteria);}catch(e){throw new BadRequest((e as Error).message);}
        if(criteria.name!==current.criteria.name)throw new BadRequest('기존 프로필 이름을 유지하세요.');
        if(isDomesticInput(current.input))criteria.context??=[];
        else delete criteria.context;
        current.criteria=criteria;
        current.revision++;
        scan=true;
      }else if(q.action==='auto'){
        current.auto=q.auto===true;
        if(!current.auto)delete current.recovery;
        if(!current.auto && current.desk?.schedule.enabled){
          current.desk.schedule.enabled=false;
          current.desk.revision++;
        }
      }else if(q.action==='run'){
        if(current.lastAttempt && Date.now()-Date.parse(current.lastAttempt)<30_000)
          throw new BadRequest('수동 재조회는 30초 간격으로 가능합니다.');
        scan=true;
      }else if(q.action==='decision'){
        const row=current.rows.find(row=>row.article.url===q.url && row.at===q.at);
        if(!row || row.decisions.length!==q.version) throw new BadRequest('검수 기록이 바뀌었습니다. 새로고침 후 다시 확인하세요.');
        if(typeof q.choice!=='string'||!Object.hasOwn(choices,q.choice)||
          typeof q.reviewer!=='string'||!q.reviewer.trim()||q.reviewer.length>50||
          typeof q.reason!=='string'||q.reason.length>300||row.decisions.length>=20)
          throw new BadRequest('검수자와 판정 내용을 확인하세요. 건당 기록 한도는 20회입니다.');
        row.decisions.push({choice:q.choice as Choice,reviewer:q.reviewer.trim(),reason:q.reason.trim(),at:new Date().toISOString()});
        if(!acceptable(row))for(const s of studiesFor(all)){
          s.hits=s.hits.filter(h=>h.profileId!==current!.id || articleKey(h.row)!==articleKey(row));
        }
        updateTrend(current,Date.now());
      }else throw new BadRequest('지원하지 않는 요청입니다.');
    }
    if(q.action!=='run') save(p,all);
    if(q.action==='remove')for(const b of current.desk?.reports??[])if(b.plates)removePlates(plateDir(p),b.plates);
    if(scan) begin(p,current);
    return {status:200,body:view(p,current.id,scope)};
  } catch(e){
    if(e instanceof BadRequest) return {status:400,body:{message:e.message}};
    return {status:500,body:{message:'프로필 저장소를 확인하세요.'}};
  }
}
