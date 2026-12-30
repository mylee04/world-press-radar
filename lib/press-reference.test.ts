import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvTemplate, parseObserved, parseReceipts, parseReference } from './press-reference';

const head='기관,매체유형,매체명,발행시각,기사ID';
const ref=head+',관련여부\n';
const obs=head+',선정여부,수집시각\n';
const log='기관,회차,마감시각,접수시각,상태\n';
const day='2026-12-01 06:30';
const line='시청,웹,예시신문,'+day+',https://example.org/news/01';
const expected=Date.UTC(2026,10,30,21,30);

test('UTF-8 templates round-trip quoted names, IDs, decisions and optional receipt times',()=>{
  const agency='가상시, "대변인실"';
  const reference=parseReference(csvTemplate('reference',agency));
  const observed=parseObserved(csvTemplate('observed',agency));
  const receipts=parseReceipts(csvTemplate('receipts',agency));
  assert.deepEqual(reference.map(r=>r.kind),['web','print','broadcast']);
  assert.ok([...reference,...observed,...receipts].every(r=>r.agency===agency));
  assert.deepEqual(observed.map(r=>r.id),reference.map(r=>r.id));
  assert.deepEqual(reference.map(r=>r.relevant),[true,false,true]);
  assert.deepEqual(observed.map(r=>r.selected),[true,false,true]);
  assert.equal(receipts[0].received,receipts[0].due-5*60000);
  assert.equal(receipts[1].received,undefined);
});
test('normalizes web comparison URLs and rejects credentialed links, executable values and duplicate IDs',()=>{
  const url='https://EXAMPLE.org/news/01?utm_source=x&foo=1';
  assert.equal(parseReference(ref+line.replace('https://example.org/news/01',url)+',관련')[0].id,
    'https://example.org/news/01?foo=1');
  assert.throws(()=>parseReference(ref+line+',관련\r\n'+line+'?fbclid=y,무관'),/3행.*2행.*중복/);
  for(const bad of ['javascript:alert(1)','http:example.com','https://user:pwd@example.org/abc','https://exam ple.org/','//example.org','https://example.org/%ZZ']){
    assert.throws(()=>parseReference(ref+line.replace('https://example.org/news/01',bad)+',관련'),/2행/);
  }
  assert.throws(()=>parseReference(ref+line.replace('시청','"  ＝1+2"')+',관련'),/수식/);
  const template=csvTemplate('observed','\u200B=1+2');
  assert.ok(template.includes("\"'=1+2\""));
});
test('keeps offline story IDs separate by media type and supplier',()=>{
  const record='시청,지면,신문사,'+day+',００7,관련';
  const rows=[record,record.replace('지면','방송'),record.replace('신문사','신문사2')];
  const values=parseReference(ref+rows.join('\n'));
  assert.equal(new Set(values.map(r=>r.id)).size,3);
  assert.ok(values[0].id.startsWith('print:'));
  assert.throws(()=>parseReference(ref+record+'\n'+record.replace('００7','007')),/중복/);
  assert.throws(()=>parseReference(ref+record.replace('００7','https://example.org/')),/공급사/);
});
test('parses KST local and explicit ISO offsets independently of process time zone',()=>{
  for(const value of [day,'2026-12-01T06:30+09:00','2026-11-30T21:30:00Z','2026-11-30T15:30:00.000-0600']){
    assert.equal(parseReference(ref+line.replace(day,value)+',무관')[0].published,expected);
  }
  for(const t of ['','2026-02-29 06:00','2026-04-31T18:00:00Z','2026-12-01T06:30','2026-12-01T24:01Z','2026-12-01T06:30+15:00']){
    assert.throws(()=>parseReference(ref+line.replace(day,t)+',관련'),/발행시각/);
  }
  assert.throws(()=>parseObserved(obs+line+',선정,2026-12-01 06:29'),/수집시각/);
  assert.throws(()=>parseObserved(obs+line+',미상,'+day),/선정여부/);
});
test('one delivery per key, explicit acknowledgment required, missing rows kept',()=>{
  const key='시청,2026-12-01 조간,'+day+',';
  assert.equal(parseReceipts(log+key+',실패')[0].state,'실패');
  assert.equal(parseReceipts(log+key+'2026-12-01 06:45,접수')[0].received,expected+15*60000);
  assert.throws(()=>parseReceipts(log+key+',접수'),/접수시각/);
  assert.throws(()=>parseReceipts(log+key+day+',미접수'),/접수시각/);
  assert.throws(()=>parseReceipts(log+key+',완료'),/상태/);
  assert.throws(()=>parseReceipts(log+key+',미확인\n'+key+',미접수'),/회차.*중복/);
});
test('rejects mixed profiles, malformed quoting, missing cells, invalid headers and oversized inputs',()=>{
  const good=line+',관련';
  assert.throws(()=>parseReference(ref+good+'\n'+good.replace('시청','구청')),/프로필/);
  for(const bad of ['"시청,웹','"시청"가,웹','시"청,웹',good+',',line,good.replace('웹','TV'),good.replace('관련','1')]){
    assert.throws(()=>parseReference(ref+bad),/2행/);
  }
  assert.throws(()=>parseReference(ref.replace('기관','업체')+good),/열 이름/);
  assert.throws(()=>parseReference(ref),/한 건/);
  assert.throws(()=>parseReference(ref+'가'.repeat(3_400_000)),/10MB/);
  assert.throws(()=>parseReference(ref+(good+'\n').repeat(30001)),/30,000/);
});
