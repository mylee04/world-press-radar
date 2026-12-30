import agencies from '../data/press-agencies.json';
import { koreanHolidays2027, type AgencyId } from './agency-presets';
import type { DeliverySlot } from './press-punctuality';
import type { ReferenceRow } from './press-reference';
import { kst } from './foreign-monitor';

export {agencies};

// Build obligations from the tender calendar, never from successful uploads.
// Exact KST deadline matching prevents an 08:00 run from satisfying a 07:00 obligation.
export function trialCalendar(id:AgencyId,start:number,end:number,now:number,slots:DeliverySlot[],gold:ReferenceRow[]){
  const spec=agencies[id];
  const output:DeliverySlot[]=[];
  const byTime=new Map<number,DeliverySlot>();
  const warnings:string[]=[];
  const days=new Set<string>();
  let unrecorded=0;
  if(end-start>366*86400000)throw Error('모의 검수 기간은 한 번에 최대 366일입니다.');
  for(const s of slots){
    if(s.due<start||s.due>=end||s.due>now)continue;
    if(byTime.has(s.due))throw Error('같은 시각의 납품 회차가 중복되었습니다. 수정본은 원본과 분리하세요.');
    byTime.set(s.due,s);
  }
  for(let t=start;t<end&&t<=now;t+=86400000){
    const date=kst(t).slice(0,10);
    const weekday=new Date(date+'T00:00:00Z').getUTCDay();
    if(!weekday||weekday===6||koreanHolidays2027.includes(date))continue;
    const due=Date.parse(date+'T'+spec.deadline+':00+09:00');
    if(due>now)continue;
    const existing=byTime.get(due);
    if(!existing)unrecorded++;
    output.push(existing??{key:date+' 조간 (대장 없음)',due,state:'대장 없음'});
    days.add(date);
    byTime.delete(due);
  }
  if(!kst(start).startsWith('2027')||!kst(end-1).startsWith('2027'))warnings.push('2027년 외 날짜에는 주말만 제외했습니다. 다른 연도의 휴무일은 별도 대장으로 검증하세요.');
  if(unrecorded)warnings.push('과업 마감에 맞는 기록이 없는 '+unrecorded+'회를 미확인으로 포함했습니다.');
  if(byTime.size)warnings.push('지정 마감과 다른 '+byTime.size+'회는 모의 검수 일정에서 제외했습니다.');
  const required=[...spec.print,...spec.web,...spec.broadcast];
  const sources=new Set(gold.map(r=>r.source));
  const missing=required.filter(name=>!sources.has(name));
  const sampled=new Set(gold.map(r=>kst(r.published).slice(0,10)).filter(date=>days.has(date)));
  const outside=[...sources].filter(s=>!required.includes(s));
  if(outside.length)throw Error('지정 매체와 다른 이름이 있습니다. 매체명을 확인하거나 일반 대조를 선택하세요. '+outside.slice(0,4).join(', '));
  return {id,slots:output,warnings,required:required.length,missing,sampled:sampled.size,
    print:new Set(gold.filter(r=>r.kind==='print'&&spec.print.includes(r.source)).map(r=>r.source)).size,
    broadcast:new Set(gold.filter(r=>r.kind==='broadcast'&&spec.broadcast.some(name=>name===r.source)).map(r=>r.source)).size};
}
