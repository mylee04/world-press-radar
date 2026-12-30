import { agencies, trialCalendar } from './agency-trial';
import type { AgencyId } from './agency-presets';
import { evidenceIdentity } from './press-quality-key';
import { kst } from './foreign-monitor';
import { csvCell } from './press-match';
import { punctuality, type DeliverySlot } from './press-punctuality';
import type { MediaKind, ObservedRow, ReferenceRow } from './press-reference';
import type { EvidenceResult } from './press-observation';

export const mediaNames={web:'웹',print:'지면',broadcast:'방송'} as const;
export const outcomes={
  hit:'관련 · 선정',rejected:'관련 · 선별 누락',absent:'관련 · 수집 기록 없음',late:'관련 · 기간 후 수집',
  falseAlarm:'무관 · 오탐',correct:'무관 · 제외',unseen:'무관 · 기간 내 미수집',
};
type Observed=ObservedRow & {model?:string;rule?:string;choice?:string};
export type EvaluationInput={
  agency:string; start:number; end:number; now:number; gold:ReferenceRow[]; observations:Observed[];
  trial?:AgencyId; corrections?:{key:string; requested:number; received?:number}[];
  slots:(DeliverySlot & {agency?:string})[]; provenance:string; warnings:string[];
};
export type Comparison={ref:ReferenceRow; seen?:Observed; result:keyof typeof outcomes};
export function ratio(value:number,total:number){
  return {value,total,label:total?(100*value/total).toFixed(1)+'%':'산출 불가'};
}
export function stats(items:Comparison[]){
  const count=(key:keyof typeof outcomes)=>items.filter(i=>i.result===key).length;
  const positive=items.filter(i=>i.ref.relevant).length;
  const tp=count('hit'),fp=count('falseAlarm'),tn=count('correct'),fn=count('rejected');
  return {positive,negative:items.length-positive,tp,fp,tn,fn,uncollected:count('absent'),late:count('late'),
    coverage:ratio(tp+fn,positive),miss:ratio(positive-tp,positive),recall:ratio(tp,positive),
    precision:ratio(tp,tp+fp),falseRate:ratio(fp,fp+tn),noise:ratio(fp,tp+fp),screenRecall:ratio(tp,tp+fn)};
}
export function period(from:string,through:string){
  function midnight(day:string){
    const t=Date.parse(day+'T00:00:00+09:00');
    if(!Number.isFinite(t)||kst(t).slice(0,10)!==day)throw Error('실제 달력 날짜를 선택하세요.');
    return t;
  }
  const start=midnight(from),end=midnight(through)+86400000;
  if(start>=end)throw Error('종료일은 시작일 이후로 지정하세요. 같은 날도 가능합니다.');
  return {start,end};
}
export function compare(input:EvaluationInput){
  const {agency,start,end,now,gold,observations,slots,provenance}=input;
  if(!agency||![start,end,now].every(Number.isFinite)||start>=end||start>now)throw Error('기관과 평가 기간을 확인하세요.');
  const warnings=[...input.warnings];
  if(end>now)warnings.push('아직 끝나지 않은 기간입니다. 현재 시각까지의 중간 결과입니다.');
  if(gold.some(r=>r.agency!==agency)||observations.some(r=>r.agency!==agency)||slots.some(r=>r.agency!==undefined&&r.agency!==agency))
    throw Error('정답표, 수집 기록과 납품대장의 기관명이 모두 같아야 합니다.');
  const inside=(t:number)=>t>=start&&t<end&&t<=now;
  const truth=gold.filter(r=>inside(r.published));
  if(!truth.length)throw Error('평가 기간에 발행된 정답 기사가 없습니다. 기간과 한국 시각을 확인하세요.');
  const ids=new Set(truth.map(r=>r.id));
  const readings=new Map(observations.map(r=>[r.id,r]));
  if(ids.size!==truth.length||readings.size!==observations.length||new Set(slots.map(s=>s.key)).size!==slots.length)
    throw Error('중복된 기사 또는 회차가 있습니다.');
  const items=truth.map((ref):Comparison=>{
    const seen=readings.get(ref.id);
    if(seen && (seen.kind!==ref.kind||seen.source!==ref.source||kst(seen.published).slice(0,10)!==kst(ref.published).slice(0,10)))
      throw Error('같은 기사ID의 매체·발행일이 다릅니다. '+ref.source+' · '+ref.id);
    const found=seen&&inside(seen.collected);
    const result=ref.relevant?
      (!found?(seen?'late':'absent'):seen.selected?'hit':'rejected'):
      (!found?'unseen':seen.selected?'falseAlarm':'correct');
    return {ref,seen,result};
  });
  const trial=input.trial?trialCalendar(input.trial,start,end,now,slots,truth):undefined;
  if(trial)warnings.push(...trial.warnings);
  const delivery=punctuality(trial?.slots??slots,start,end,now);
  const corrections=(input.corrections??[]).filter(c=>inside(c.requested)).map(c=>{
    const received=c.received&&c.received>=c.requested&&c.received<=now?c.received:undefined;
    return {...c,received,state:received?received-c.requested<=600000?'10분 이내':'10분 초과':now-c.requested>600000?'10분 경과 · 미접수':'접수 대기'};
  });
  const total=stats(items);
  const outside=observations.filter(r=>inside(r.published)&&inside(r.collected)&&!ids.has(r.id)).length;
  if(outside)warnings.push('정답표에 없는 수집 기사 '+outside+'건은 오탐으로 간주하지 않고 평가에서 제외했습니다.');
  if(!total.positive)warnings.push('관련 정답이 없어 수집률과 누락률을 산출할 수 없습니다.');
  if(!total.falseRate.total)warnings.push('기간 내 수집한 무관 정답이 없어 오탐률을 산출할 수 없습니다.');
  if(!delivery.total)warnings.push('마감이 지난 납품 의무 기록이 없습니다. 정시 납품률은 산출할 수 없습니다.');
  const groups=(Object.keys(mediaNames) as MediaKind[]).map(kind=>{
    const list=items.filter(x=>x.ref.kind===kind);
    return {kind,count:list.length,...stats(list)};
  }).filter(g=>g.count);
  return {agency,start,end,now,provenance,items,groups,total,delivery,trial,corrections,ontime:ratio(delivery.onTime,delivery.total),
    outside,skipped:gold.length-truth.length,warnings};
}
export type QualityReport=ReturnType<typeof compare>;
export async function evidenceKeys(profile:string,refs:ReferenceRow[]){
  if(!refs.length||refs.length>5000||refs.some(r=>r.kind!=='web'))throw Error('운영 프로필은 웹 정답 기사 1~5,000건만 대조합니다. 지면·방송은 별도 수집대장을 이용하세요.');
  const encoder=new TextEncoder();
  return Promise.all(refs.map(async r=>{
    const bytes=await crypto.subtle.digest('SHA-256',encoder.encode(profile+'\n'+evidenceIdentity(r.id)));
    return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
  }));
}
export function liveInput(gold:ReferenceRow[],e:EvidenceResult,start:number,end:number,external?:DeliverySlot[]):EvaluationInput{
  if(!e.successes||!e.first||!e.last||e.found.length!==gold.length)throw Error('선별 평가 기록이 아직 없습니다. 다음 정상 수집 후 확인하세요.');
  const warnings:string[]=[];
  const times=e.completed.filter(t=>t>=start&&t<end&&t<=e.now);
  if(!times.length)throw Error('선택한 기간에 성공한 운영 수집 기록이 없습니다. 해당 기간의 수집대장을 사용하세요.');
  const gap=times.some((t,i)=>t-(times[i-1]??start)>30*60_000);
  if(gap||start<e.first||times[times.length-1]<Math.min(end,e.now)-30*60_000||!e.auto||e.truncated)
    warnings.push('수집 기록이 일부 기간에만 있습니다. 기록이 없는 기사는 미수집으로 집계되므로 입찰 실적으로 사용하지 마세요.');
  if(e.errors||e.partial||e.invalid)warnings.push('일부 수집 '+e.partial+'회, 실패 '+e.errors+'회, 시각·매체 등 식별 정보 부족 '+e.invalid+'건이 있습니다.');
  if(!external&&(!e.activeSince||e.activeSince>start))warnings.push('현재 자동 일정 이전 구간은 전체 납품 의무를 알 수 없습니다. 별도 납품대장으로 확인하세요.');
  const observations=e.found.flatMap((data,i)=>data?[{agency:e.name,kind:'web' as const,id:gold[i].id,...data,selected:data.choice!=='exclude'}]:[]);
  return {agency:e.name,start,end,now:e.now,gold,observations,slots:external??e.slots,corrections:external?[]:e.corrections,warnings,
    provenance:'운영 웹 최초 선별 · 후보와 검토 대상 포함 · 기록 '+kst(e.first)+' ~ '+kst(e.last)+' KST · 정상 또는 일부 수집 '+e.successes+'회'+(external?' · 납품은 별도 대장 기준':'')};
}
const stamp=(t?:number)=>t===undefined?'':new Date(t).toISOString();
export function qualityCsv(report:QualityReport){
  const {total:t,delivery:d}=report;
  const rows:string[][]=[
    ['기관','시작 UTC','종료 UTC (미포함)','산출 UTC','근거'],
    [report.agency,stamp(report.start),stamp(report.end),stamp(report.now),report.provenance],
    ...report.warnings.map(w=>['주의',w]),['지표','분자','분모','값','정의'],
  ];
  if(report.trial){
    const trial=report.trial, spec=agencies[trial.id];
    rows.push(['모의 검수',spec.name,spec.notice,spec.deadline,spec.format],
      ['마감 경과 근무일',String(d.total),'정답 표본이 있는 근무일',String(trial.sampled)],
      ['정답표에 없는 매체',...trial.missing],['계약 및 납품 형태 확인은 별도 증빙 필요']);
  }
  for(const [name,m,formula] of [
    ['수집률',t.coverage,'기간 내 수집한 관련 기사 / 관련 정답'],
    ['오탐률',t.falseRate,'선정한 무관 기사 / 기간 내 수집한 무관 정답'],
    ['누락률',t.miss,'미수집과 선별 누락 / 관련 정답'],
    ['정시 납품률',report.ontime,'마감까지 접수 / 마감 경과 예정 회차'],
    ['정밀도',t.precision,'선정한 관련 기사 / 정답표에서 선정한 기사'],
    ['재현율',t.recall,'선정한 관련 기사 / 관련 정답'],
    ['수집 후 재현율',t.screenRecall,'선정한 관련 기사 / 수집한 관련 정답'],
    ['선정 중 무관 비율',t.noise,'선정한 무관 기사 / 정답표에서 선정한 기사'],
  ] as const)rows.push([name,String(m.value),String(m.total),m.label,formula]);
  rows.push(['평가 제외','기간 밖 정답 '+report.skipped+'건','정답 밖 수집 '+report.outside+'건'],
    ['매체유형','매체명','정답 발행 UTC','기사ID','정답','대조 결과','수집 UTC','기록 발행 UTC','최초 분류','모델','규칙']);
  for(const {ref,seen,result} of report.items)rows.push([mediaNames[ref.kind],ref.source,stamp(ref.published),ref.id,
    ref.relevant?'관련':'무관',outcomes[result],stamp(seen?.collected),stamp(seen?.published),seen?.choice??'',seen?.model??'',seen?.rule??'']);
  rows.push(['회차','마감 UTC','접수 UTC','상태','정시 여부']);
  for(const row of d.rows)rows.push([row.key,stamp(row.due),stamp(row.received),row.state,
    !row.received||row.received>report.now?'접수 미확인':row.received<=row.due?'정시':'지연']);
  if(report.corrections.length)rows.push(['수정 회차','요청 UTC','재접수 UTC','내부 목표'],...report.corrections.map(c=>
    [c.key,stamp(c.requested),stamp(c.received),c.state]));
  return '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n');
}

// Re-importable, label-scoped exports let operators join disjoint batches without
// extending the retention of server-side evidence or disclosing article text.
export function batchCsv(v:QualityReport,kind:'receipts'|'observed'){
  const rows=kind==='receipts'?[
    ['기관','회차','마감시각','접수시각','상태'],
    ...v.delivery.rows.map(r=>[v.agency,r.key,stamp(r.due),stamp(r.received),r.received?'접수':'미확인'])
  ]:[
    ['기관','매체유형','매체명','발행시각','기사ID','선정여부','수집시각'],
    ...v.items.flatMap(({seen})=>seen?[[v.agency,mediaNames[seen.kind],seen.source,stamp(seen.published),
      seen.kind==='web'?seen.id:decodeURIComponent(seen.id.split(':').slice(2).join(':')),
      seen.selected?'선정':'제외',stamp(seen.collected)]]:[])
  ];
  return '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n');
}
