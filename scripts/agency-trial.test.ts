import {test} from 'node:test';
import assert from 'node:assert/strict';
import {audit,cadenceTable,references,trialDays} from './agency-trial';
import type {EvidenceResult} from '../lib/press-observation';
import {defaultSchedule,issueFor} from '../lib/press-schedule';
import {briefCommand, type BriefWatch} from '../lib/press-briefing';
import {koreanHolidays2027} from '../lib/agency-presets';

const day='2027-01-04';
const name='군포시 언론 동향 · 내부 시범';
const schedule={...defaultSchedule,enabled:true,daily:true,holidays:koreanHolidays2027,morning:'07:00'};
const slot=issueFor(schedule,day,'조간');
const csv=['기관,매체유형,매체명,발행시각,기사ID,관련여부',
  name+',웹,뉴스1,2026-12-31 06:30,https://example.com/1,관련',
  name+',웹,신아일보,2027-01-03 10:00,https://example.com/2,관련',
  name+',웹,신아일보,2027-01-04 06:29,https://example.com/3,무관'].join('\n');
const refs=references('gunpo',day,csv);
const watch:BriefWatch={id:'test',input:'kr',revision:1,auto:true,rows:[],
  criteria:{name,topics:[],exclusions:[],keywords:['군포시'],alerts:[]}};
briefCommand(watch,{op:'settings',revision:0,schedule},slot.start);
const board=briefCommand(watch,{op:'create',revision:1,day,edition:'조간'},slot.due);
const evidence:EvidenceResult={name,profile:watch.id,auto:true,input:'kr',now:slot.due+1000,first:slot.start,last:slot.due,
  total:3,successes:2,errors:0,invalid:0,partial:0,truncated:false,completed:[slot.start,slot.due],activeSince:slot.start,
  found:refs.map(({published,source},i)=>({published,source,collected:slot.due+(i===1?1:0),choice:'review',rule:'test',model:'test'})),
  corrections:[],slots:[]};

test('ten workdays include the holiday rollover exactly once and exclude next-cutoff headlines',()=>{
  assert.deepEqual(trialDays(),[4,5,6,7,8,11,12,13,14,15].map(n=>'2027-01-'+String(n).padStart(2,'0')));
  for(const value of ['2026-12-31 06:29','2027-01-04 06:30'])
    assert.throws(()=>references('gunpo',day,csv.replace('2027-01-04 06:29',value)),/집계 범위/);
  assert.throws(()=>references('gunpo',day,csv.replace('뉴스1','다른 매체')),/매체/);
  assert.throws(()=>references('chungnam',day,csv),/기관/);
});
test('collection and delivery deadlines are inclusive, approval or a draft alone is not a receipt',()=>{
  const {summary,report}=audit('gunpo',day,refs,board,evidence);
  assert.equal(summary.draft,'정시');
  assert.equal(summary.status,'미확인');
  assert.equal(summary.hit,1);
  assert.equal(summary.fp,1);
  assert.equal(report?.total.late,1);
  assert.equal(report?.delivery.missing,1);
  const receipt={key:board.selected!.key,due:slot.due,received:slot.due,state:'접수'};
  const checked=(received:number)=>audit('gunpo',day,refs,board,{...evidence,slots:[{...receipt,received}]}).summary.status;
  assert.equal(checked(slot.due),'정시');
  assert.equal(checked(slot.due+1),'지연');
  assert.equal(checked(evidence.now+1),'미확인');
  assert.throws(()=>audit('gunpo',day,refs,board,{...evidence,now:slot.due-1}),/마감 전/);
});
test('an absent sample or a scan after the deadline alone cannot establish a score',()=>{
  const noSample=audit('gunpo',day,[],board,{...evidence,found:[]});
  assert.equal(noSample.summary.collected,null);
  const late=audit('gunpo',day,refs,board,{...evidence,completed:[slot.due+1]});
  assert.equal(late.summary.hit,null);
  assert.equal(late.rows.length,refs.length);
  const wrong=audit('gunpo',day,refs,{...board,selected:undefined},evidence);
  assert.equal(wrong.summary.draft,'미확인');
});

test('per-publisher export separates independent positives and rejects the wrong deadline',()=>{
  const cadence={start:slot.start,end:slot.end,due:slot.due,incomplete:true,step:[1,2],attempts:2,errors:0,
    sources:[{source:'신아일보',retried:1,failed:0,recovered:1,gap:0,counts:[2,1]}],
    matches:[[false,false],[true,false],[true,true]]};
  const out=cadenceTable('gunpo',day,refs,{...evidence,cadence})!;
  assert.equal(out.trim().split('\n').length,37);
  assert.match(out,/"일부 구간","신아일보","2","0","1","1","0","0","2","1","1","1","0"/);
  assert.equal(cadenceTable('gunpo',day,refs,{...evidence,cadence:{...cadence,due:slot.due+1}}),undefined);
});
