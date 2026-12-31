import { kst } from './foreign-monitor';
import { publisherCountry } from './policy-coverage';
import type { AnalysisHit, Study, StudyWatch } from './press-analysis';

const day=86_400_000;
export const periodDays=400;
export const spans={month:'월간',quarter:'분기',half:'반기',year:'연간'} as const;
export type Span=keyof typeof spans;
type Day={date:string;confirmed:number;pending:number;rejected:number;countries:Record<string,number>};
export type PeriodRecord={
  id:string;kind:Study['kind'];profiles:string[];agency:string;
  start:number;end:number;enabled:number;partial:boolean;days:Day[];
};
type Owner=StudyWatch & {periods?:PeriodRecord[]};
export const recordsFor=(watches:Owner[])=>watches.flatMap(w=>w.periods??[]);

function newDay(date:string):Day{return {date,confirmed:0,pending:0,rejected:0,countries:{}};}
function count(record:PeriodRecord,hit:AnalysisHit){
  const article=hit.row.article;
  const at=Date.parse(article.publicationDatetime);
  if(!(at>=record.start&&at<record.end)){record.partial=true;return;}
  const date=kst(at).slice(0,10);
  let item=record.days.find(d=>d.date===date);
  if(!item){item=newDay(date);record.days.push(item);}
  if(hit.relevant==='confirmed'){
    const code=publisherCountry(article.sourceCountry)||'ZZ';
    item.confirmed++;
    item.countries[code]=(item.countries[code]??0)+1;
  }else if(hit.relevant==='rejected')item.rejected++;
  else item.pending++;
}

export function startPeriod(s:Study,now:number):PeriodRecord{
  return {id:s.id,kind:s.kind,profiles:[...s.profiles],agency:s.kind==='release'?s.agency:'',
    start:s.start,end:s.end,enabled:now,partial:!!(s.limited||s.fallback),days:[]};
}

// Only expired evidence is frozen. A correction or exclusion while a hit is live
// changes the report immediately, without an additional stored copy of that hit.
export function periodView(record:PeriodRecord,s?:Study):PeriodRecord{
  if(!s)return record;
  const result=structuredClone(record);
  result.partial||=!!(s.limited||s.fallback||s.profiles.some(id=>!s.scans[id]));
  for(const hit of s.hits)count(result,hit);
  return result;
}
export function expirePeriods(all:Owner[],now:number){
  const ids=new Set(all.map(w=>w.id));
  let changed=false;
  for(const w of all){
    if(!w.periods?.length)continue;
    const before=w.periods.length;
    w.periods=w.periods.filter(r=>r.end>now-periodDays*day&&r.profiles.every(id=>ids.has(id)));
    if(w.periods.length!==before)changed=true;
  }
  return changed;
}

// Called only in the same mutation that removes these hits from the seven-day window.
export function freezePeriod(w:Owner,s:Study,hits:AnalysisHit[],ending:boolean){
  const r=w.periods?.find(v=>v.id===s.id);
  if(!r)return;
  r.partial||=!!(s.limited||s.fallback||s.profiles.some(id=>!s.scans[id]));
  for(const h of hits)count(r,h);
  if(ending)r.days.sort((a,b)=>a.date.localeCompare(b.date));
}

export function bounds(month:string,span:Span){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!Object.hasOwn(spans,span))throw Error('집계 기준 월을 확인하세요.');
  const [year,m]=month.split('-').map(Number);
  const size={month:1,quarter:3,half:6,year:12}[span];
  const first=Math.floor((m-1)/size)*size;
  const iso=(offset:number)=>new Date(Date.UTC(year,first+offset,1)).toISOString().slice(0,10);
  return {from:iso(0),until:iso(size),last:new Date(Date.UTC(year,first+size,0)).toISOString().slice(0,10)};
}

export function periodReport(records:PeriodRecord[],month:string,span:Span,now:number){
  const {from,until,last}=bounds(month,span);
  const start=Date.parse(from+'T00:00:00+09:00'),end=Date.parse(until+'T00:00:00+09:00');
  const items=records.filter(r=>r.start<end&&r.end>start&&r.start<=now);
  const total=newDay('합계');
  const days=new Map<string,Day>();
  for(const r of items)for(const d of r.days){
    if(d.date<from||d.date>=until)continue;
    const bucket=days.get(d.date)??newDay(d.date);
    days.set(d.date,bucket);
    for(const row of [bucket,total]){
      row.confirmed+=d.confirmed;row.pending+=d.pending;row.rejected+=d.rejected;
      for(const [code,n] of Object.entries(d.countries))row.countries[code]=(row.countries[code]??0)+n;
    }
  }
  const daily=[...days.values()].sort((a,b)=>a.date.localeCompare(b.date));
  const countries=Object.entries(total.countries).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  const partial=items.filter(i=>i.partial).length;
  const ongoing=items.filter(i=>i.end>now).length;
  return {from,last,items,partial,ongoing,total,daily,countries,now};
}

export function periodCsv(report:ReturnType<typeof periodReport>,label:string,demo:boolean){
  const {from,last,items,partial,ongoing,daily,total,countries,now}=report;
  const cell=(v:string|number)=>{
    if(typeof v==='number')return String(v);
    const text=v.replace(/[\x00-\x1f]/gu,' ');
    return '"'+(/^[\s\p{Cf}]*[=+@-]/u.test(text.normalize('NFKC'))?"'":'')+text.replaceAll('"','""')+'"';
  };
  const table=[
    [demo?'가상 예시':'내부 검토용',label,from,last,'집계 시각 KST',kst(now)],
    ['분석 수',items.length,'일부 자료',partial,'분석 중',ongoing],
    ['발행일 기준, 등록한 분석별로 합산. 같은 기사가 여러 분석에 중복될 수 있음. 없는 날짜는 미집계.'],
    ['발행일 KST','관련 확정','검토 대기','제외',...countries.map(([c])=>'확정 '+(c==='ZZ'?'국가 미상':c))],
    ...[...daily,total].map(d=>[d.date,d.confirmed,d.pending,d.rejected,...countries.map(([c])=>d.countries[c]??0)])
  ];
  return '\uFEFF'+table.map(row=>row.map(cell).join(',')).join('\r\n');
}
