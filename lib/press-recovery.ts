import { dueIssue, type BriefWatch } from './press-briefing';

const minute=60_000;
export const normalScanInterval=15*minute;
export type Recovery={prepare:number; failures:number; next?:number};
export type ScheduledWatch=BriefWatch & {recovery?:Recovery};

// Only the current edition can trigger extra attempts. Recovery concerns
// collection and screening only, never approval, publishing or delivery.
export function shouldScan(w:ScheduledWatch,now:number){
  if(!w.auto)return false;
  const last=Date.parse(w.lastAttempt||'');
  if(!Number.isFinite(last))return true;
  const issue=dueIssue(w,now);
  if(issue){
    if(last<Math.max(issue.prepare,w.desk!.since))return true;
    const retry=w.recovery;
    if(w.error && retry?.prepare===issue.prepare && retry.next && now<issue.due)
      return now>=retry.next;
  }
  return now-last>=normalScanInterval;
}

export function afterFailure(w:ScheduledWatch,started:number,now:number):Recovery|undefined{
  const issue=dueIssue(w,started);
  if(!issue || now>=issue.due)return;
  const failures=(w.recovery?.prepare===issue.prepare?w.recovery.failures:0)+1;
  const delay=[2,5][failures-1];
  const planned=now+delay*minute;
  const next=Math.min(planned,issue.due-2*minute);
  return {prepare:issue.prepare,failures,...(delay && next>=now+minute?{next}:{})};
}
