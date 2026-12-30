import { issueKey, type Brief, type BriefWatch } from './press-briefing';
import { latestPrepared } from './press-schedule';

export type DeliverySlot = {key:string; due:number; received?:number; state:string};
const week = 7 * 86400000;
const status:Record<Brief['status'],string> = {
  draft:'승인 대기', approved:'승인·미발송', queued:'전송 예약', sending:'전송 중',
  failed:'접수 미확인', sent:'접수 시각 미확인',
};

function receipt(at:number|undefined,now:number):at is number {
  return at!==undefined && Number.isSafeInteger(at) && at>0 && at<=now;
}

export function deliverySlots(w:BriefWatch,now:number):DeliverySlot[] {
  const desk=w.desk;
  if(!desk) return [];
  const {schedule,since,reports}=desk;
  const slots=new Map<string,DeliverySlot>();
  // Only the current schedule has an activation time. Apply the same KST calendar,
  // preparation boundary and rolling retention horizon as dueIssue and pruneBriefs.
  if(w.auto && schedule.enabled && Number.isFinite(since) && since>0) {
    let issue=latestPrepared(schedule,now);
    while(issue.prepare>=since && issue.prepare>now-week) {
      const key=issueKey(issue);
      // A report can also disappear when any of its source rows expires.
      if(issue.due<=now) slots.set(key,{key,due:issue.due,state:'미생성·기록 없음'});
      issue=latestPrepared(schedule,issue.prepare-1);
    }
  }
  for(const report of reports) {
    const {key,issue,history}=report;
    // A settings change must not move an existing report's original deadline.
    const expected=slots.delete(key);
    if(issue.due>now || issue.end<=now-week) continue;
    if(!expected && report.status==='draft' && !history.some(h=>h.event==='전송 시작')) continue;
    const slot:DeliverySlot={key,due:issue.due,state:status[report.status]};
    if(report.status==='sent') {
      const at=history.find(h=>h.event==='수신 서버 접수')?.at;
      if(receipt(at,now) && at>=report.created) {
        slot.received=at;
        slot.state='수신 서버 접수';
      }
    }
    slots.set(key,slot);
  }
  return [...slots.values()].sort((a,b)=>a.due-b.due);
}

// For independent schedules, each input row represents one obligation and
// received must be an actual acknowledgement time. Count by deadline, not receipt.
export function punctuality(slots:DeliverySlot[],start:number,end:number,now:number) {
  const rows=slots.filter(s=>s.due>=start && s.due<end && s.due<=now).sort((a,b)=>a.due-b.due);
  let onTime=0,late=0,missing=0;
  for(const {due,received} of rows) {
    if(!receipt(received,now)) missing++;
    else if(received<=due) onTime++;
    else late++;
  }
  return {total:rows.length,onTime,late,missing,rows};
}
