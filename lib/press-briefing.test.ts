import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  briefCommand, briefEntries, captureDue, dueIssue, finishDelivery, issueRows,
  prepareDelivery, pruneBriefs, type Brief, type BriefWatch,
} from './press-briefing';
import type { Choice, Match, Screened } from './press-match';
import { defaultSchedule, issueFor } from './press-schedule';

const schedule = {...defaultSchedule, enabled:true, weekdays:false};
const morning = issueFor(schedule,'2027-01-02','조간');
const {prepare,due} = morning;
const iso = (at:number) => new Date(at).toISOString();
const target = {id:'unit-inbox',label:'업무 수신함'};
const queue = {op:'queue',confirm:true,targetId:target.id};
const week = 7 * 86400000;

function row(id:string, time=prepare-1, kind:Match['kind']='candidate', choice?:Choice):Screened {
  return {
    article:{title:'군포시 교통 대책',url:'https://example.org/'+id,source:'가상 지역신문',
      publicationDatetime:iso(time),sourceCountry:'KR',language:'ko',country:'',snippet:'제공 제외 발췌문'},
    at:iso(prepare),model:'fixture',rule:'fixture',
    match:{kind,hit:'군포시',against:'',urgent:'',similarity:null,topic:'',learned:'',tone:'미판정'},
    decisions:choice ? [{choice,at:iso(prepare),reviewer:'내부 검수자',reason:'내부 메모'}] : [],
  };
}

function profile(rows = [row('included'),row('omitted',prepare-2,'review')]):BriefWatch {
  const w:BriefWatch = {
    id:'profile-id',input:'kr',revision:1,auto:true,rows,
    criteria:{name:'군포시',keywords:['군포시'],topics:[],exclusions:[],alerts:[]},
    scan:{at:iso(prepare),model:'fixture',input:rows.length,matched:rows.length,excluded:0,partial:false,feeds:[]},
  };
  briefCommand(w,{op:'settings',revision:0,schedule},prepare-1000);
  return w;
}

function identity(b:Brief) {
  return {key:b.key,version:b.version,created:b.created};
}
function approval(b:Brief) {
  return {...identity(b),op:'approve',reviewer:'검수 담당자',basis:'내부 검토용 제공 근거',rights:true,
    edits:b.edits.map((_,i)=>({include:i===0,urgent:i===0,summary:i===0?'승인한 요약':'제외된 내용'}))};
}
function approvedProfile() {
  const w=profile();
  const draft=captureDue(w,prepare,prepare)!;
  const approved=briefCommand(w,approval(draft),prepare+1).selected!;
  return {w,approved};
}

test('automatic issues require a successful scan at the cutoff and capture once per KST edition', () => {
  const w=profile();
  assert.equal(dueIssue(w,prepare-1),undefined);
  assert.deepEqual(dueIssue(w,prepare),morning);
  w.auto=false;
  assert.equal(dueIssue(w,prepare),undefined);
  w.auto=true;
  w.scan!.at=iso(prepare-1);
  assert.equal(captureDue(w,prepare,due),undefined);
  w.scan!.at=iso(prepare);
  w.error='수집 실패';
  assert.equal(captureDue(w,prepare,due),undefined);
  delete w.error;
  assert.equal(captureDue(w,prepare,due)?.partial,false);
  assert.equal(captureDue(w,prepare+1,due),undefined);
  const evening=issueFor(schedule,morning.day,'석간');
  w.scan!.at=iso(evening.prepare);
  w.scan!.partial=true;
  assert.equal(captureDue(w,evening.prepare,evening.due)?.partial,true);
  assert.deepEqual(w.desk!.reports.map(b=>b.issue),[evening,morning]);
});

test('Korean publishers only, half-open windows, reviewer overrides and snapshot minimization', () => {
  const overseas=row('other');
  overseas.article.sourceCountry='US';
  const selected=row('restored',prepare-1,'exclude','priority');
  const first=row('first',morning.start);
  const w=profile([row('late',morning.end),row('early',morning.start-1),overseas,
    row('machine',prepare-1,'exclude'),row('excluded',prepare-1,'candidate','exclude'),
    row('muted',prepare-1,'candidate','mute'),first,selected]);
  assert.deepEqual(issueRows(w,morning),[selected,first]);
  const b=captureDue(w,prepare,due)!;
  assert.equal(b.rows[0].article.snippet,'');
  assert.equal(b.rows[0].decisions[0].reason,'');
  assert.equal(b.rows[0].decisions[0].reviewer,'');
  assert.equal(b.edits[0].urgent,true);
  assert.equal(selected.decisions[0].reason,'내부 메모');
  assert.deepEqual(briefEntries(b),[]);
});

test('expiry follows both publication window and earliest retained article selection', () => {
  const w=profile();
  w.rows[0].at=iso(prepare-60000);
  captureDue(w,prepare,due);
  assert.equal(pruneBriefs(w,prepare-60000+week-1),false);
  assert.equal(pruneBriefs(w,prepare-60000+week),true);
  assert.equal(w.desk!.reports.length,0);
  const empty=profile([]);
  captureDue(empty,prepare,due);
  assert.equal(pruneBriefs(empty,morning.end+week),true);
});

test('saving edits invalidates old approvals and approval requires reviewed content and rights', () => {
  const w=profile();
  const draft=captureDue(w,prepare,prepare)!;
  const saved=briefCommand(w,{...approval(draft),op:'save'},prepare+1).selected!;
  assert.equal(saved.status,'draft');
  assert.equal(saved.edits[0].summary,'승인한 요약');
  assert.throws(()=>briefCommand(w,approval(draft),prepare+2));
  assert.throws(()=>briefCommand(w,{...approval(saved),created:0},prepare+2));
  assert.throws(()=>briefCommand(w,{...approval(saved),rights:false},prepare+2));
  assert.throws(()=>briefCommand(w,{...approval(saved),edits:saved.edits.map(e=>({...e,summary:''}))},prepare+2));
  assert.throws(()=>briefCommand(w,{...approval(saved),edits:saved.edits.map(e=>({...e,include:false}))},prepare+2));
  assert.equal(w.desk!.reports[0].status,'draft');
  assert.equal(w.desk!.reports[0].approvedAt,undefined);
});

test('reservation needs the configured target and consent; revoking approval cancels delivery', () => {
  const {w,approved}=approvedProfile();
  const req={...identity(approved),...queue};
  assert.throws(()=>briefCommand(w,req,prepare+2));
  assert.throws(()=>briefCommand(w,{...req,targetId:'different'},prepare+2,target));
  assert.throws(()=>briefCommand(w,{...req,confirm:false},prepare+2,target));
  const queued=briefCommand(w,req,prepare+2,target).selected!;
  assert.equal(prepareDelivery(w,{...queued,approvedAt:undefined},due),undefined);
  const draft=briefCommand(w,{...identity(queued),op:'revise'},prepare+3).selected!;
  assert.equal(draft.status,'draft');
  assert.equal(draft.approvedAt,undefined);
  assert.equal(draft.target,undefined);
  assert.deepEqual(briefEntries(draft),[]);
  assert.equal(prepareDelivery(w,draft,due),undefined);
  assert.throws(()=>briefCommand(w,{...identity(draft),...queue},due,target));
});

test('only approved item fields are delivered once, with stable idempotency on confirmed retry', () => {
  const {w,approved}=approvedProfile();
  const b=briefCommand(w,{...identity(approved),...queue},prepare+2,target).selected!;
  assert.equal(prepareDelivery(w,b,due-1),undefined);
  const job=prepareDelivery(w,b,due)!;
  assert.equal(job.target,target.id);
  assert.deepEqual(job.payload,{issue:morning,approvedAt:approved.approvedAt,partial:false,items:[{
    source:'가상 지역신문',url:'https://example.org/included',published:iso(prepare-1),summary:'승인한 요약',urgent:true,
  }]});
  assert.equal(prepareDelivery(w,b,due+1),undefined);
  finishDelivery(b,false,due+2);
  assert.equal(b.status,'failed');
  assert.equal(prepareDelivery(w,b,due+3),undefined);
  assert.throws(()=>briefCommand(w,{...identity(b),...queue,targetId:'changed'},due+4,{...target,id:'changed'}));
  const retry=briefCommand(w,{...identity(b),...queue},due+4,target).selected!;
  assert.deepEqual(prepareDelivery(w,retry,due+5),job);
  finishDelivery(retry,true,due+6);
  assert.equal(retry.status,'sent');
  assert.equal(prepareDelivery(w,retry,due+7),undefined);
  assert.throws(()=>briefCommand(w,{...identity(retry),...queue},due+8,target));
});

test('daily brief contains only two consecutive approved editions and closes again on revision',()=>{
  const evening=issueFor(schedule,morning.day,'석간');
  const w=profile([row('a'),row('b',evening.start+60000)]);
  const am=captureDue(w,prepare,prepare)!;
  assert.equal(briefCommand(w,{...approval(am),overview:'조간 소식'},due).daily,undefined);
  w.scan!.at=iso(evening.end);
  const pm=captureDue(w,evening.end,evening.end)!;
  assert.equal(briefCommand(w,{op:'open'},evening.end).daily,undefined);
  const board=briefCommand(w,{...approval(pm),overview:'석간 소식'},evening.due);
  assert.equal(board.daily?.entries.length,2);
  assert.equal(board.daily?.overview,'조간\n조간 소식\n\n석간\n석간 소식');
  assert.equal(board.daily?.issue.start,am.issue.start);
  const open=briefCommand(w,{...identity(board.selected!),op:'revise'},evening.due+1);
  assert.equal(open.daily,undefined);
});

test('an explicitly queued two-minute lead changes only dispatch time, never the delivery deadline',()=>{
  const {w,approved}=approvedProfile();
  const b=briefCommand(w,{...identity(approved),...queue,early:true},prepare+2,target).selected!;
  assert.equal(b.issue.due,due);
  assert.equal(b.dispatchAt,due-120000);
  assert.equal(prepareDelivery(w,b,due-120001),undefined);
  assert.equal(prepareDelivery(w,b,due-120000)?.payload.issue.due,due);
  finishDelivery(b,true,due-5000);
  assert.equal(b.status,'sent');
});
