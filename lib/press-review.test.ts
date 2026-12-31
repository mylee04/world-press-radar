import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefCommand, type BriefWatch } from './press-briefing';
import { defaultSchedule, issueFor } from './press-schedule';
import { type Choice, type Screened } from './press-match';
import { selectionNotes } from './press-review';
import sample from '../data/domestic-preview.json';

const issue=issueFor(defaultSchedule,'2026-12-30','석간');
function pick(id:number,choice:Choice,at:number):Screened{
  const original=sample.rows[id] as Screened;
  return {...original,article:{...original.article,publicationDatetime:new Date(at).toISOString()},
    decisions:[{choice,reviewer:'시연 담당자',reason:'',at:original.at}]};
}

test('selected news from the exact cutoff to just before the deadline belongs to the next interval',()=>{
  const rows=[pick(0,'include',issue.end-1),pick(1,'priority',issue.end),pick(2,'exclude',issue.end),
    pick(8,'include',issue.due-15*60000),pick(4,'include',issue.due)];
  assert.deepEqual(selectionNotes(rows,issue).map(n=>n.row),[rows[1],rows[3]]);
});

test('comparison detects later exclusions, changes in urgency and missing selections without rewriting a saved issue',()=>{
  const w:BriefWatch={id:'test',revision:1,criteria:sample.criteria,input:'kr',auto:false,
    rows:[pick(0,'include',issue.start),pick(1,'priority',issue.start),pick(2,'exclude',issue.start)]};
  const b=briefCommand(w,{op:'create',day:issue.day,edition:issue.edition,revision:0},issue.due).selected!;
  const before=JSON.stringify(b);
  assert.deepEqual(selectionNotes(w.rows,issue,b),[]);
  const rows=[pick(0,'exclude',issue.start),pick(1,'include',issue.start),pick(2,'include',issue.start)];
  assert.deepEqual(selectionNotes(rows,issue,b).map(n=>n.reason),
    ['제외했으나 보고서에 포함','긴급 표시가 다름','선정했으나 회차 후보에 없음']);
  assert.equal(JSON.stringify(b),before);
});
