import type { Scan } from './press-match';
import type { Issue } from './press-schedule';

type Cycle={n:number; retried:string[]; failed:string[]; recovered:string[]; gap:string[]};
export type Attempt={at:number; error:boolean; cycle?:Cycle};
export type Sightings={published:number; source:string; spans?:number[]};

// Store only consecutive run numbers on an existing article ID. A failed or
// skipped observation must break the span even when the article returns.
export function recordAppearance(row:Sightings,n:number){
  const spans=row.spans??=[];
  if(spans.at(-1)===n)return;
  if(spans.at(-1)===n-1)spans[spans.length-1]=n;
  else spans.push(n,n);
}
export function cycleStats(n:number,feeds:Scan['feeds']):Cycle{
  const result:Cycle={n,retried:[],failed:[],recovered:[],gap:[]};
  for(const f of feeds){
    const success=f.status==='ok'||f.status==='empty';
    if(f.retried){
      result.retried.push(f.source);
      if(success)result.recovered.push(f.source);
    }
    if(!success)result.failed.push(f.source);
    if(f.gap||f.overflow)result.gap.push(f.source);
  }
  return result;
}

// Subsample actual attempts backwards from the last one completed by the
// deadline. A missing attempt is never replaced by a nearby successful one.
export function replayCadence(scans:Attempt[],articles:Record<string,Sightings>,keys:string[],issue:Issue,now:number,truncated=false){
  const attempts=scans.filter(s=>s.at>=issue.start&&s.at<=issue.due&&s.at<=now);
  const cycles=attempts.flatMap(s=>s.cycle?[s.cycle]:[]);
  if(!cycles.length)return;
  const first=cycles[0].n,last=cycles.at(-1)!.n;
  const times=attempts.filter(s=>s.cycle).map(s=>s.at);
  const incomplete=truncated||now<issue.due||cycles.length!==attempts.length||
    times.some((t,i)=>t-(times[i-1]??issue.start)>1800000)||issue.due-times.at(-1)!>1800000;
  const step=[1,2,4,24,48];
  const rows=new Map<string,{source:string;counts:number[];retried:number;recovered:number;failed:number;gap:number}>();
  function row(source:string){
    let r=rows.get(source);
    if(!r){
      r={source,counts:step.map(()=>0),retried:0,recovered:0,failed:0,gap:0};
      rows.set(source,r);
    }
    return r;
  }
  for(const cycle of cycles)for(const field of ['retried','recovered','failed','gap'] as const){
    for(const source of cycle[field])row(source)[field]++;
  }
  function appeared(a:Sightings|undefined,stride:number){
    if(!a?.spans||a.published<issue.start||a.published>=issue.end)return false;
    for(let i=0;i<a.spans.length;i+=2){
      const low=Math.max(first,a.spans[i]), high=Math.min(last,a.spans[i+1]);
      const latestSelected=last-Math.ceil((last-high)/stride)*stride;
      if(high>=low&&latestSelected>=low)return true;
    }
    return false;
  }
  for(const a of Object.values(articles)){
    if(!appeared(a,1))continue;
    const r=row(a.source);
    step.forEach((stride,i)=>{if(stride===1||appeared(a,stride))r.counts[i]++;});
  }
  return {step,attempts:cycles.length,errors:attempts.filter(s=>s.error).length,incomplete,
    start:issue.start,end:issue.end,due:issue.due,sources:[...rows.values()],
    matches:keys.map(k=>step.map(stride=>appeared(articles[k],stride)))};
}
