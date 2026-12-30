// Run after the morning deadlines. Read the pilot profiles without creating or sending a brief.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { agencies } from '../lib/agency-trial';
import { koreanHolidays2027, type AgencyId } from '../lib/agency-presets';
import { defaultSchedule, issueFor, nextIssue } from '../lib/press-schedule';
import { parseReference, type ReferenceRow } from '../lib/press-reference';
import { qualityUrl } from '../lib/press-quality-key';
import { batchCsv, compare, liveInput, qualityCsv, ratio } from '../lib/press-quality';
import { webKey, type EvidenceResult } from '../lib/press-observation';
import { csvCell } from '../lib/press-match';
import { issueKey, type Board } from '../lib/press-briefing';

const ids:AgencyId[]=['gunpo','chungnam'];
const names={gunpo:'군포시 언론 동향 · 내부 시범',chungnam:'충청남도 도정 · 내부 시범'};
const schedule=(id:AgencyId)=>({...defaultSchedule,enabled:true,morning:agencies[id].deadline,daily:true,holidays:koreanHolidays2027});
const issue=(id:AgencyId,day:string)=>issueFor(schedule(id),day,'조간');
const stamp=(t:number)=>new Date(t+9*3600000).toISOString().slice(0,19).replace('T',' ');
export function trialDays(){
  const days:string[]=[];
  let after=Date.parse('2027-01-01T00:00:00+09:00');
  while(days.length<10){
    const next=nextIssue(schedule('gunpo'),after);
    days.push(next.day);
    after=next.due;
  }
  return days;
}
export function references(id:AgencyId,day:string,csv:string){
  const refs=parseReference(csv);
  const {start,end}=issue(id,day);
  const spec=agencies[id];
  const sources=new Set([...spec.print,...spec.broadcast,...spec.web]);
  if(refs.length>5000)throw Error('한 회차의 웹 대조는 최대 5,000건입니다.');
  for(const r of refs){
    if(r.agency!==names[id]||r.kind!=='web'||!sources.has(r.source))throw Error('기관 또는 지정 웹 매체를 확인하세요. '+r.source);
    if(r.published<start||r.published>=end)throw Error('이번 조간 집계 범위 밖 기사입니다. '+r.id);
  }
  return refs;
}

// Publication stops at preparation. Collection and receipt are counted through the exact deadline.
export function audit(id:AgencyId,day:string,refs:ReferenceRow[],board:Board,ev:EvidenceResult){
  const slot=issue(id,day);
  if(ev.now<slot.due)throw Error('마감 전에는 결과를 확정하지 않습니다.');
  if(ev.name!==names[id]||ev.input!=='kr'||ev.found.length!==refs.length)throw Error('시범 프로필과 수집 기록이 일치하지 않습니다.');
  const key=issueKey(slot);
  const draft=board.selected?.key===key ? board.selected : undefined;
  const onSchedule=draft && draft.issue.due===slot.due && draft.issue.start===slot.start && draft.issue.end===slot.end;
  const delivery=ev.slots.find(r=>r.key===key&&r.due===slot.due);
  const slots=[delivery??{key,due:slot.due,state:'접수 근거 없음'}];
  const notes:string[]=[];
  if(!board.schedule.enabled||!board.schedule.daily||board.schedule.morning!==agencies[id].deadline||!ev.auto)
    notes.push('자동 일정 확인 필요');
  if(!onSchedule)notes.push(draft?'초안의 집계 구간 또는 마감이 다름':'해당 회차 초안 없음');
  if(draft?.partial)notes.push('일부 자료로 작성한 초안');
  const created=onSchedule?draft.created:undefined;
  const included=new Map((onSchedule?draft.rows:[]).map((r,i)=>[qualityUrl(r.article.url),draft!.edits[i].include]));
  const rows=refs.map((r,i)=>{
    const found=ev.found[i];
    return [r.source,r.id,r.relevant?'관련':'무관',found?stamp(found.collected):'미확인',found?.choice??'미확인',
      included.has(r.id)?included.get(r.id)?'포함':'검토 목록':'목록 없음'];
  });
  const n=refs.filter(r=>r.relevant).length;
  const reviewed=refs.filter(r=>r.relevant&&included.has(r.id)).length;
  const timely=!!created&&created<=slot.due;
  const times=ev.completed.filter(t=>t>=slot.start&&t<=slot.due);
  const noScans=!times.length;
  if(noScans)notes.push('해당 기간에 수집 기록 없음');
  if(!refs.length)notes.push('독립 정답표 미확보');
  if(refs.length&&(!n||n===refs.length))notes.push('관련 또는 무관 표본 부족');
  const report=refs.length&&!noScans ? compare({...liveInput(refs,ev,slot.start,slot.due+1,slots),
    corrections:ev.corrections.filter(c=>c.key.startsWith(key+' 수정 '))}) : undefined;
  if(report)notes.push(...report.warnings);
  const received=delivery?.received;
  const status=received&&received<=ev.now?(received<=slot.due?'정시':'지연'):'미확인';
  return {summary:{day,id,deadline:stamp(slot.due),checked:stamp(ev.now),scans:times.length,
    created:created?stamp(created):'',draft:created?(timely?'정시':'지연'):'미확인',
    received:status==='미확인'?'':stamp(received!),status,sample:refs.length,related:n,reviewed,
    collected:report?report.total.tp+report.total.fn:null,hit:report?.total.tp??null,fp:report?.total.fp??null,
    notes},rows,report};
}

export function cadenceTable(id:AgencyId,day:string,refs:ReferenceRow[],ev:EvidenceResult){
  const data=ev.cadence;
  const slot=issue(id,day);
  if(!data||data.start!==slot.start||data.end!==slot.end||data.due!==slot.due)return;
  const spec=agencies[id];
  const required=[...spec.print,...spec.web,...spec.broadcast];
  const columns=data.step.map(n=>n===1?'관측 전체':n+'회마다');
  const lines:(string|number)[][]=[['기관','조간','기록 범위','매체','모니터링 횟수','조회 전체 실패','매체 재시도','재시도 회복','매체 조회 실패','목록 단절 또는 한도 초과',
    ...columns.map(v=>'웹 기사 · '+v),'관련 정답',...columns.map(v=>'관련 기사 · '+v)]];
  for(const source of required){
    const result=data.sources.find(r=>r.source===source);
    const relevant=refs.flatMap((r,i)=>r.source===source&&r.relevant?[i]:[]);
    const matches=data.step.map((_,j)=>relevant.filter(i=>data.matches[i][j]&&ev.found[i]?.source===source).length);
    lines.push([spec.name,day,data.incomplete?'일부 구간':'관측 구간',source,data.attempts,data.errors,
      result?.retried??'',result?.recovered??'',result?.failed??'',result?.gap??'',
      ...(result?.counts??columns.map(()=>'')),relevant.length,...(relevant.length&&result?matches:columns.map(()=>''))]);
  }
  return table(lines);
}

type Summary=ReturnType<typeof audit>['summary'];
const table=(lines:(string|number)[][])=>'\uFEFF'+lines.map(r=>r.map(s=>csvCell(String(s))).join(',')).join('\r\n')+'\r\n';
function progress(root:string,now:number){
  const lines=[['회차','기관','집계 시작 KST','집계 종료 전 KST','마감 KST','상태','정답 기사','관련 기사','마감 내 수집','마감 내 검출','오탐','검수 목록의 관련 기사','수집률','재현율','정밀도','초안 생성 KST','초안','수신 서버 접수 KST','접수','주의사항']];
  for(const day of trialDays())for(const id of ids){
    const slot=issue(id,day);
    const file=resolve(root,day,id,'result.json');
    const s:Summary|undefined=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):undefined;
    const cells=s?[s.sample,s.related,s.collected??'',s.hit??'',s.fp??'',s.reviewed,
      s.collected===null?'':ratio(s.collected,s.related).label,s.hit===null?'':ratio(s.hit,s.related).label,
      s.hit===null?'':ratio(s.hit,s.hit+(s.fp??0)).label,s.created,s.draft,s.received,s.status,s.notes.join(' / ')]:Array(14).fill('');
    lines.push([day,agencies[id].name,stamp(slot.start),stamp(slot.end),stamp(slot.due),
      !s?slot.due>now?'예정':'기록 없음':s.hit===null?'평가 보류':'표본 대조',...cells.map(String)]);
  }
  const tmp=resolve(root,'progress.'+process.pid+'.tmp');
  writeFileSync(tmp,table(lines),{mode:0o600});
  renameSync(tmp,resolve(root,'progress.csv'));
}
async function readApi<T>(path:string,body?:object):Promise<T>{
  const policies=JSON.parse(process.env.NEWS_API_TOKEN_POLICIES??'[]');
  const token=policies.find((p:{roles:string[]})=>p.roles.includes('admin'))?.token;
  if(!token)throw Error('로컬 운영 환경 설정을 확인하세요.');
  const response=await fetch('http://127.0.0.1:4100/api/press?scope='+path,{
    method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:body?JSON.stringify(body):undefined});
  if(!response.ok)throw Error('운영 대조 실패 HTTP '+response.status);
  return response.json() as Promise<T>;
}

async function run(){
  const [day,folder]=process.argv.slice(2);
  if(!folder||!(day==='plan'||day==='2026-12-31'||trialDays().includes(day)))throw Error('plan 또는 시범 날짜와 기록 폴더를 지정하세요.');
  const root=resolve(folder);
  mkdirSync(root,{recursive:true,mode:0o700});
  progress(root,Date.now());
  if(day==='plan')return;
  if(ids.every(id=>Date.now()<issue(id,day).due))throw Error('아직 마감된 회차가 없습니다.');
  const {profiles}=await readApi<{profiles:{name:string;id:string;input:string}[]}>('quality');
  for(const id of ids){
    try{
      if(Date.now()<issue(id,day).due){console.log(day,id,'마감 대기');continue;}
      const dir=resolve(root,day,id);
      const file=resolve(root,day,id+'.csv');
      const text=existsSync(file)?readFileSync(file,'utf8'):'';
      const digest=createHash('sha256').update(text).digest('hex');
      if(existsSync(dir)){
        const old=JSON.parse(readFileSync(resolve(dir,'result.json'),'utf8'));
        if(old.digest!==digest)throw Error('최초 대조 후 정답표가 변경되어 덮어쓰지 않습니다.');
        console.log(day,id,'이미 저장된 회차');continue;
      }
      const refs=text?references(id,day,text):[];
      const matches=profiles.filter(p=>p.name===names[id]&&p.input==='kr');
      if(matches.length!==1)throw Error('시범 프로필을 확인하세요.');
      const profile=matches[0].id;
      const board=await readApi<Board>('kr',{action:'brief',op:'open',id:profile,key:issueKey(issue(id,day))});
      const ev=await readApi<EvidenceResult>('quality',{action:'quality',id:profile,cadenceDay:day,keys:refs.map(r=>webKey(profile,r.id))});
      const {summary,rows,report}=audit(id,day,refs,board,ev);
      const tmp=dir+'.'+process.pid+'.tmp';
      mkdirSync(tmp,{recursive:true,mode:0o700});
      const write=(name:string,data:string)=>writeFileSync(resolve(tmp,name),data,{mode:0o600,flag:'wx'});
      const cadence=cadenceTable(id,day,refs,ev);
      if(cadence)write('cadence.csv',cadence);
      if(!cadence||ev.cadence?.incomplete)summary.notes.push('수집 간격 비교 자료가 없거나 일부 구간에만 있습니다.');
      if(report){
        write('observed.csv',batchCsv(report,'observed'));
        write('receipts.csv',batchCsv(report,'receipts'));
        write('audit.csv',qualityCsv(report));
      }
      write('review.csv',table([['매체','기사ID','정답','최초 수집 KST','최초 분류','대조 시점 초안'],...rows]));
      write('result.json',JSON.stringify({...summary,digest},null,2)+'\n');
      renameSync(tmp,dir);
      console.log(day,id,summary);
    }catch(e){
      process.exitCode=1;
      console.error(day,id,(e as Error).message);
    }
  }
  progress(root,Date.now());
}
if(import.meta.main)run().catch(e=>{console.error((e as Error).message);process.exitCode=1;});
