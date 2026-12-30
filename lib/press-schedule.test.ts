import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultSchedule, issueFor, latestPrepared, nextIssue, parseSchedule } from './press-schedule';

const kst = (value: string) => Date.parse(value + ':00+09:00');
const daily = {...defaultSchedule,weekdays:false};

test('schedule validates clock halves, flags, integer lead and both directions between cutoffs',()=>{
  assert.deepEqual(parseSchedule(defaultSchedule),defaultSchedule);
  for (const patch of [
    {morning:'8:00'}, {morning:'12:00'}, {evening:'11:59'}, {evening:'24:00'}, {evening:'17:60'},
    {lead:-1}, {lead:0.5}, {lead:181}, {lead:'30'}, {weekdays:1}, {enabled:'true'},
    {morning:'11:45',evening:'12:15'}, {morning:'00:15',evening:'23:45'},
  ]) assert.throws(()=>parseSchedule({...daily,...patch}),/[가-힣]/);
  assert.equal(parseSchedule({...daily,lead:180}).lead,180);
  assert.equal(parseSchedule({...daily,morning:'00:00',evening:'23:59',lead:0}).lead,0);
  assert.throws(()=>parseSchedule(null));
});

test('Friday evening through Monday morning is contiguous and only active dates are selectable',()=>{
  const s = defaultSchedule;
  const friday = issueFor(s,'2027-01-01','석간');
  const monday = issueFor(s,'2027-01-04','조간');
  assert.equal(monday.start,kst('2027-01-01T17:30'));
  assert.equal(monday.start,friday.end);
  assert.equal(monday.end,kst('2027-01-04T07:30'));
  assert.equal(monday.prepare,monday.end);
  assert.equal(monday.due,kst('2027-01-04T08:00'));
  assert.equal(issueFor(s,monday.day,'석간').start,monday.end);
  for (const day of ['2027-01-02','2027-01-03','2027-02-29','2027-01-32','2027-1-4',''])
    assert.throws(()=>issueFor(s,day,'조간'),/[가-힣]/);
  for (const now of [friday.due,kst('2027-01-02T15:00'),monday.prepare-1]) {
    assert.deepEqual(nextIssue(s,now),monday);
    assert.deepEqual(latestPrepared(s,now),friday);
  }
  assert.deepEqual(nextIssue(s,friday.due-1),friday);
  assert.deepEqual(latestPrepared(s,monday.prepare),monday);
  assert.deepEqual(nextIssue(s,monday.due),issueFor(s,monday.day,'석간'));
  assert.deepEqual(latestPrepared(s,monday.due),monday);
});

test('cross-midnight preparation works on weekends and across years',()=>{
  const s = {...daily,morning:'00:15',lead:60};
  const first = issueFor(s,'2027-01-01','조간');
  assert.equal(first.prepare,kst('2026-12-31T23:15'));
  assert.deepEqual(nextIssue(s,first.prepare),first);
  assert.deepEqual(latestPrepared(s,first.prepare),first);
  assert.equal(latestPrepared(s,first.prepare-1).day,'2026-12-31');
  const saturday = issueFor(s,'2027-01-02','조간');
  assert.equal(saturday.start,issueFor(s,first.day,'석간').end);
  const weekdays = {...s,weekdays:true};
  assert.equal(latestPrepared(weekdays,kst('2027-01-03T23:15')).day,'2027-01-04');
});

test('zero lead hands off at the exact deadline even on leap day',()=>{
  const s = {...daily,lead:0};
  const leap = issueFor(s,'2028-02-29','석간');
  assert.equal(leap.due,leap.end);
  assert.deepEqual(latestPrepared(s,leap.due),leap);
  assert.deepEqual(nextIssue(s,leap.due),issueFor(s,'2028-03-01','조간'));
  assert.throws(()=>nextIssue(s,NaN));
  assert.throws(()=>latestPrepared(s,Infinity));
});

test('a single morning issue collects a full day and carries weekend and holiday articles forward',()=>{
  const s=parseSchedule({...defaultSchedule,morning:'07:00',daily:true,holidays:['2027-01-12','2027-01-11','2027-01-11']});
  assert.deepEqual(s.holidays,['2027-01-11','2027-01-12']);
  const friday=issueFor(s,'2027-01-08','조간');
  const wednesday=issueFor(s,'2027-01-13','조간');
  assert.equal(friday.end-friday.start,86400000);
  assert.equal(friday.end,kst('2027-01-08T06:30'));
  assert.equal(wednesday.start,friday.end);
  assert.equal(wednesday.due,kst('2027-01-13T07:00'));
  assert.deepEqual(nextIssue(s,friday.due),wednesday);
  assert.deepEqual(latestPrepared(s,wednesday.prepare-1),friday);
  assert.deepEqual(latestPrepared(s,wednesday.prepare),wednesday);
  assert.throws(()=>issueFor(s,'2027-01-13','석간'));
  assert.throws(()=>issueFor(s,'2027-01-11','조간'));
  for(const patch of [{daily:'true'},{holidays:'2027-01-01'},{holidays:['2027-02-29']}])
    assert.throws(()=>parseSchedule({...s,...patch}));
  const twice={...s,daily:false,morning:'06:30'};
  assert.equal(issueFor(twice,wednesday.day,'조간').start,issueFor(twice,friday.day,'석간').end);
});
