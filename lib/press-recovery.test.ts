import assert from 'node:assert/strict';
import {test} from 'node:test';
import {activationNotice, defaultSchedule, issueFor, nextIssue} from './press-schedule';
import {captureDue, dueIssue, pruneBriefs} from './press-briefing';
import {afterFailure, shouldScan, type ScheduledWatch} from './press-recovery';
import {domesticWindow} from './domestic-rss';
import {koreanHolidays2027} from './agency-presets';

const min=60_000;
const iso=(ms:number)=>new Date(ms).toISOString();
const monday='2027-01-04';
const schedule={...defaultSchedule,morning:'06:30',enabled:true,daily:true,holidays:koreanHolidays2027};
const first=issueFor(schedule,monday,'조간');
function profile(since:number):ScheduledWatch{
  return {id:'fixture',auto:true,input:'kr',revision:1,rows:[],
    criteria:{name:'기관',keywords:['교육'],topics:[],alerts:[],exclusions:[]},
    desk:{schedule,since,revision:1,reports:[]}};
}
function success(w:ScheduledWatch,start:number){
  w.lastAttempt=iso(start);
  w.scan={model:'fixture',at:w.lastAttempt,partial:false,input:1,matched:0,excluded:1,feeds:[]};
  delete w.error;delete w.recovery;
  return captureDue(w,start,start+30000);
}
function fail(w:ScheduledWatch,at:number){
  w.error='수집 실패';w.lastAttempt=iso(at);
  w.recovery=afterFailure(w,at,at);
}

test('late enablement before the deadline triggers a fresh, partial edition, never a retroactive edition',()=>{
  const now=first.prepare+8*min;
  const w=profile(now);
  w.lastAttempt=iso(now-100);
  assert.match(activationNotice(schedule,now),/22분/);
  assert.ok(shouldScan(w,now));
  assert.equal(success(w,now-100),undefined);
  assert.equal(success(w,now)?.partial,true);
  assert.equal(success(w,now+1),undefined);
  assert.equal(dueIssue(profile(first.due+1),first.due+1),undefined);
  assert.match(activationNotice(schedule,first.due+1),/마감이 지났습니다/);
});

test('at most two early retries survive a restart without falling into a tight loop',()=>{
  const w=profile(first.start);
  const t=first.prepare;
  fail(w,t);
  assert.equal(shouldScan(w,t+min),false);
  assert.equal(shouldScan(JSON.parse(JSON.stringify(w)),t+2*min),true);
  fail(w,t+2*min);
  assert.equal(shouldScan(w,t+6*min),false);
  assert.equal(shouldScan(w,t+7*min),true);
  fail(w,t+7*min);
  assert.equal(w.recovery?.next,undefined);
  assert.equal(shouldScan(w,t+21*min),false);
  assert.equal(shouldScan(w,t+22*min),true);
  assert.equal(shouldScan({...w,auto:false},first.due),false);
  fail(w,first.due-min);
  assert.equal(w.recovery?.next,undefined);
});

test('fifteen simulated days with a holiday, daily outages and restarts preserve ten distinct working days per agency',()=>{
  for(const morning of ['06:30','07:00']){
    const start=Date.parse('2027-01-01T00:00:00+09:00');
    let w=profile(start);
    w.desk!.schedule={...schedule,morning};
    const days=new Set<string>();
    for(let t=start;t<start+15*86400000;t+=min){
      if(!shouldScan(w,t))continue;
      const next=nextIssue(w.desk!.schedule,t);
      if(next.prepare===t){
        fail(w,t);
        w=JSON.parse(JSON.stringify(w));
        continue;
      }
      const b=success(w,t);
      if(b){
        assert.equal(b.status,'draft');
        assert.equal(b.created,next.prepare+2.5*min);
        assert.ok(b.created<b.issue.due);
        assert.ok(!days.has(b.key));days.add(b.key);
        assert.equal(b.deliveries,undefined);
      }
      pruneBriefs(w,t);
      assert.ok(w.desk!.reports.length<=6);
    }
    assert.equal(days.size,10);
    assert.ok(days.has('2027-01-04 조간')&&days.has('2027-01-15 조간'));
  }
});

test('large bursts recover older entries from the same response within a fixed global budget',()=>{
  const batch=Array.from({length:5},(_,i)=>({source:'지역'+i,status:'ok',checkedAt:iso(first.prepare),
    items:Array.from({length:300},(_,j)=>({publicationDatetime:iso(first.prepare-j*min),title:'사업',snippet:'',
      source:'지역'+i,url:'https://example.org/'+i+'/'+j,language:'ko',country:'',sourceCountry:'KR'}))}));
  const prior=batch.map(f=>({source:f.source,cursor:f.items[275].publicationDatetime}));
  const result=domesticWindow(batch,prior);
  assert.equal(result.items.length,5*150+600);
  assert.equal(result.feeds[0].count,276);
  assert.equal(result.feeds.at(-1)?.overflow,30);
  assert.equal(result.feeds.reduce((n,f)=>n+f.overflow,0),30);
  const recovery=domesticWindow(batch,result.feeds);
  assert.equal(recovery.feeds.at(-1)?.count,276);
  assert.equal(recovery.feeds.at(-1)?.overflow,0);
  assert.equal(domesticWindow(batch,recovery.feeds).feeds.at(-1)?.count,50);
});
