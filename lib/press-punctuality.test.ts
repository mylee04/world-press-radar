import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishDelivery, issueKey, type Brief, type BriefWatch } from './press-briefing';
import { defaultSchedule, issueFor, type Issue } from './press-schedule';
import { deliverySlots, punctuality, type DeliverySlot } from './press-punctuality';

const schedule={...defaultSchedule,enabled:true};
const friday=issueFor(schedule,'2027-01-08','석간');
const monday=issueFor(schedule,'2027-01-11','조간');
const evening=issueFor(schedule,'2027-01-11','석간');
const week=7*86400000;
function watch(since:number,reports:Brief[]=[]):BriefWatch {
  return {id:'fixture',auto:true,input:'kr',revision:1,rows:[],
    criteria:{name:'가상 기관',keywords:[],topics:[],alerts:[],exclusions:[]},
    desk:{since,schedule:{...schedule},revision:1,reports}};
}
function report(issue:Issue,status:Brief['status']):Brief {
  return {issue,key:issueKey(issue),status,created:issue.prepare,version:1,
    partial:false,rows:[],edits:[],reviewer:'',basis:'',history:[]};
}

test('counts current editions activated before their KST deadline, skipping weekends and future deadlines',()=>{
  const w=watch(friday.prepare);
  assert.deepEqual(deliverySlots(w,monday.due-1).map(s=>s.key),[issueKey(friday)]);
  const slots=deliverySlots(w,monday.due);
  assert.deepEqual(slots.map(s=>s.key),[issueKey(friday),issueKey(monday)]);
  assert.equal(punctuality(slots,friday.due,evening.due,monday.due).missing,2);
  assert.deepEqual(deliverySlots(watch(friday.prepare+1),monday.due),slots);
  assert.deepEqual(deliverySlots(watch(friday.due-1),monday.due),slots);
  assert.deepEqual(deliverySlots(watch(friday.due),monday.due),slots.slice(1));
  assert.equal(deliverySlots(w,friday.prepare+week).some(s=>s.key===issueKey(friday)),false);
});

test('does not infer missed obligations before activation, during inactive monitoring, or from manual drafts',()=>{
  const w=watch(0,[report(friday,'draft')]);
  assert.deepEqual(deliverySlots(w,monday.due),[]);
  w.desk!.since=friday.prepare;
  w.auto=false;
  assert.deepEqual(deliverySlots(w,monday.due),[]);
  w.auto=true;
  w.desk!.schedule.enabled=false;
  assert.deepEqual(deliverySlots(w,monday.due),[]);
  w.desk!.schedule.enabled=true;
  assert.equal(deliverySlots(w,monday.due)[0].state,'승인 대기');
});

test('keeps real reports after schedule changes and never replaces the original due time with a more generous one',()=>{
  const early=issueFor({...schedule,morning:'07:00'},monday.day,'조간');
  const sent=report(early,'sending');
  finishDelivery(sent,true,early.due+1);
  const w=watch(monday.prepare,[report(friday,'approved'),sent,report(evening,'queued')]);
  const slots=deliverySlots(w,monday.due);
  assert.deepEqual(slots.map(s=>s.due),[friday.due,early.due]);
  const result=punctuality(slots,friday.due,monday.due+1,monday.due);
  assert.deepEqual([result.total,result.onTime,result.late,result.missing],[2,0,1,1]);
});

test('only a receipt proves delivery, even a one millisecond delay is late',()=>{
  for(const state of ['draft','approved','queued','sending','sent','failed'] as const) {
    const b=report(monday,state);
    b.history.push({event:'전송 시작',at:monday.due,by:''});
    const [slot]=deliverySlots(watch(monday.prepare,[b]),monday.due);
    assert.equal(slot.received,undefined);
  }
  const failed=report(friday,'sending'),sent=report(monday,'sending');
  finishDelivery(failed,false,friday.due+1);
  finishDelivery(sent,true,monday.due+1);
  const w=watch(friday.prepare,[failed,sent]);
  assert.equal(deliverySlots(w,monday.due)[1].received,undefined);
  const slots=deliverySlots(w,monday.due+1);
  const result=punctuality(slots,friday.due,monday.due+1,monday.due+1);
  assert.deepEqual([result.total,result.onTime,result.late,result.missing],[2,0,1,1]);
});

test('external deadlines use a half-open interval and the observation cutoff, without imposing internal retention',()=>{
  const start=friday.due-week,end=monday.due,now=evening.due;
  const slots:DeliverySlot[]=[
    {key:'late',due:start+1,received:end+1,state:'접수'},
    {key:'exact',due:start,received:start,state:'접수'},
    {key:'early',due:start+1,received:start,state:'접수'},
    {key:'pending',due:start+2,received:now+1,state:'확인 필요'},
    {key:'invalid',due:start+3,received:NaN,state:'확인 필요'},
    {key:'excluded',due:end,state:'다음 기간'},
    {key:'future',due:now+1,state:'예정'},
  ];
  const result=punctuality(slots,start,end,now);
  assert.deepEqual([result.total,result.onTime,result.late,result.missing],[5,2,1,2]);
  assert.equal(slots[0].key,'late');
  assert.equal(punctuality(slots,now,now+2,now).total,0);
});
