import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptanceCsv, attachment, evaluateItem, scenarios, type TrialEntry } from './agency-acceptance';

const incheon=scenarios.find(s=>s.agency==='인천광역시')!;
const climate=scenarios.find(s=>s.agency==='기후에너지환경부')!;
const entry:TrialEntry={status:'met',evidence:'시험-31',observed:'05:00',updated:Date.parse('2027-01-03T20:00:00Z')};

test('each exercise cites its original notice and keeps distinct item names',()=>{
  assert.equal(new Set(scenarios.map(s=>s.notice)).size,scenarios.length);
  for(const scenario of scenarios){
    const url=new URL(attachment(scenario));
    assert.equal(url.origin,'https://www.g2b.go.kr');
    assert.equal(url.searchParams.get('bidPbancNo'),scenario.notice);
    assert.equal(url.searchParams.get('fileSeq'),String(scenario.file));
    assert.equal(new Set(scenario.items.map(i=>i.name)).size,scenario.items.length);
    for(const item of scenario.items)assert.equal(evaluateItem(item).result,'open');
  }
});

test('Incheon requires both the editing window and a recorded reference',()=>{
  const item=incheon.items[0];
  for(const observed of ['04:45','04:45:01','04:59:59','05:00:00']){
    assert.equal(evaluateItem(item,{...entry,observed}).result,'met');
  }
  for(const observed of ['04:44:59','05:00:01','06:00']){
    assert.equal(evaluateItem(item,{...entry,observed}).result,'miss');
  }
  for(const observed of ['','25:00','04:60','05:00:60']){
    assert.equal(evaluateItem(item,{...entry,observed}).result,'open');
  }
  assert.equal(evaluateItem(item,{...entry,evidence:'  '}).result,'open');
  assert.equal(evaluateItem(item,{...entry,status:'miss'}).result,'miss');
});

test('morning and evening deadlines differ and non-clock exercises need a decision and evidence',()=>{
  const [morning,evening,broadcast]=climate.items;
  const observed='06:10:01';
  assert.equal(evaluateItem(morning,{...entry,observed}).result,'miss');
  assert.equal(evaluateItem(evening,{...entry,observed}).result,'met');
  assert.equal(evaluateItem(broadcast,{...entry,observed:'',status:'open'}).result,'open');
  assert.equal(evaluateItem(broadcast,{...entry,observed:'',evidence:''}).result,'open');
  assert.equal(evaluateItem(broadcast,{...entry,observed:''}).result,'met');
});

test('CSV shows clock overrides, unanswered items and KST with spreadsheet-safe evidence',()=>{
  const evidence='\u200B=bad,"memo"\nnext';
  const rows=acceptanceCsv(incheon,{
    [incheon.items[0].name]:{...entry,evidence,observed:'05:00:01'},
    [climate.items[0].name]:{...entry,evidence:'다른 기관'},
  }).split('\r\n');
  assert.equal(rows.length,incheon.items.length+1);
  assert.ok(rows[0].startsWith('\uFEFF'));
  assert.ok(rows[1].includes('"모의 충족","미충족","지정 시간 벗어남"'));
  assert.ok(rows[1].includes("' =bad,\"\"memo\"\" next"));
  assert.ok(rows[1].includes('2027-01-04 05:00'));
  assert.ok(rows[1].includes(attachment(incheon)));
  assert.ok(rows[2].includes('"미확인","미확인"'));
  assert.ok(rows.every(r=>!r.includes('다른 기관')));
});
