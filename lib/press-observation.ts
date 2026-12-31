import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { evidenceIdentity, qualityUrl } from './press-quality-key';
import type { Screened } from './press-match';
import type { BriefWatch } from './press-briefing';
import { cycleStats, recordAppearance, replayCadence, type Attempt, type Sightings } from './press-cadence';
import { issueFor } from './press-schedule';
import { deliverySlots } from './press-punctuality';

const week=7*86400000;
const limit=100000;
type Evidence={published:number; collected:number; source:string; choice:Screened['match']['kind']; model:string; rule:string};
type Run=Attempt & {partial:boolean; invalid:number};
type Log={articles:Record<string,Evidence & Sightings>; scans:Run[]; truncated?:number; lastCycle?:number};
export function webKey(profile:string,url:string) {
  return createHash('sha256').update(profile+'\n'+evidenceIdentity(url)).digest('hex');
}
function read(file:string,now:number):{data:Log;pruned:boolean} {
  let data:Log;
  try {data=JSON.parse(readFileSync(file,'utf8'));}
  catch(e){
    if((e as NodeJS.ErrnoException).code==='ENOENT')return {data:{articles:{},scans:[]},pruned:false};
    throw e;
  }
  const cutoff=now-week;
  let pruned=false;
  for(const key of Object.keys(data.articles))if(data.articles[key].collected<=cutoff){
    delete data.articles[key];
    pruned=true;
  }
  const scans=data.scans.length;
  data.scans=data.scans.filter(s=>s.at>cutoff);
  if(data.truncated && data.truncated<=cutoff){delete data.truncated;pruned=true;}
  return {data,pruned:pruned||data.scans.length!==scans};
}
function write(file:string,data:Log){
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(tmp,JSON.stringify(data),{mode:0o600,flag:'wx'});
    renameSync(tmp,file);
  }finally{rmSync(tmp,{force:true});}
}
export function expireEvidence(file:string,now:number){
  const {data,pruned}=read(file,now);
  if(!data.scans.length)rmSync(file,{force:true});
  else if(pruned)write(file,data);
}
// A later editorial decision or a new model run must not improve the historical prediction.
export function observe(file:string,w:BriefWatch,batch:Screened[]|null,now:number){
  const {data}=read(file,now);
  const track=w.input==='kr'&&w.auto&&w.desk?.schedule.daily&&w.desk.schedule.enabled;
  // Keep IDs monotonic across the rolling seven-day retention window.
  const n=(data.lastCycle??0)+1;
  if(track)data.lastCycle=n;
  let invalid=0,fresh=0;
  for(const row of batch??[]){
    const {source,url,publicationDatetime}=row.article;
    const published=Date.parse(publicationDatetime);
    if(!Number.isFinite(published)||!source||!qualityUrl(url)){invalid++;continue;}
    const key=webKey(w.id,url);
    if(!data.articles[key] && /^http:\/\/www\.(ccnnews|chungnamilbo)\.co\.kr\//.test(url)&&qualityUrl(url).startsWith('https:')){
      // Preserve the original classification when upgrading a pre-normalization ledger.
      const legacy=createHash('sha256').update(w.id+'\n'+qualityUrl(url).replace(/^https:/,'http:')).digest('hex');
      if(data.articles[legacy]){data.articles[key]=data.articles[legacy];delete data.articles[legacy];}
    }
    if(!data.articles[key])fresh++;
    data.articles[key]??={published,collected:now,source,choice:row.match.kind,model:row.model,rule:row.rule};
    if(track)recordAppearance(data.articles[key],n);
  }
  const keys=Object.keys(data.articles);
  if(keys.length>limit){
    for(const key of keys.slice(0,keys.length-limit))delete data.articles[key];
    data.truncated=now;
  }
  data.scans.push({at:now,partial:!!batch&&!!w.scan?.partial,error:!batch,invalid,
    ...(track?{cycle:cycleStats(n,batch?w.scan?.feeds??[]:[])}:{})});
  write(file,data);
  return fresh;
}
export function lookupEvidence(file:string,w:BriefWatch,keys:string[],now:number,day?:string){
  if(!Array.isArray(keys)||keys.length>5000||keys.some(k=>typeof k!=='string'||!/^[0-9a-f]{64}$/.test(k)))
    throw Error('정답표 식별값을 확인하세요. 운영 대조는 최대 5,000건입니다.');
  const {data}=read(file,now);
  const first=data.scans[0]?.at;
  const last=data.scans.at(-1)?.at;
  const ok=data.scans.filter(r=>!r.error);
  const found=keys.map(k=>{
    if(!data.articles[k])return null;
    const {spans,...original}=data.articles[k];
    return original;
  });
  const cadence=day&&w.input==='kr'&&w.desk?.schedule.daily?
    replayCadence(data.scans,data.articles,keys,issueFor(w.desk.schedule,day,'조간'),now,!!data.truncated):undefined;
  return {...(cadence?{cadence}:{}),now,first,last,profile:w.id,name:w.criteria.name,auto:w.auto,input:w.input,found,
    completed:ok.map(r=>r.at),total:Object.keys(data.articles).length,successes:ok.length,partial:ok.filter(r=>r.partial).length,
    errors:data.scans.length-ok.length,invalid:ok.reduce((n,r)=>n+r.invalid,0),truncated:!!data.truncated,
    activeSince:w.desk?.schedule.enabled&&w.auto?w.desk.since:undefined,
    corrections:(w.desk?.reports??[]).flatMap(b=>(b.corrections??[]).map((c,i)=>({
      key:b.key+' 수정 '+(i+1),requested:c.requestedAt,received:c.receivedAt,
    }))),
    slots:deliverySlots(w,now)};
}
export type EvidenceResult=ReturnType<typeof lookupEvidence>;
