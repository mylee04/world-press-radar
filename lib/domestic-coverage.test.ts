import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coverageRows, coverageCsv, collectionLabel, requiredNames } from './domestic-coverage';
import { brandKey, domesticPublishers, regionalCount, regions } from './domestic-publishers';

test('each primary area has distinct Korean news sources with fixed HTTPS endpoints',()=>{
  assert.equal(regions.length,18);
  assert.ok(regionalCount>=151);
  assert.deepEqual([...new Set(domesticPublishers.map(p=>p.region))], [...regions]);
  for(const values of [domesticPublishers.map(p=>brandKey(p.source)),domesticPublishers.map(p=>p.url),
    domesticPublishers.map(p=>p.articleHost)])assert.equal(new Set(values).size,domesticPublishers.length);
  assert.ok(domesticPublishers.every(p=>new URL(p.url).protocol==='https:'));
  assert.equal(coverageRows([]).length,domesticPublishers.length);
});

test('tender names are deduplicated without guessing at similar publications',()=>{
  const names=requiredNames('1. 부산 일보, 부산신문\n• 부산일보\tＫＢＳ | kbs，경기 신문');
  assert.deepEqual(names,['부산 일보','부산신문','ＫＢＳ','경기 신문']);
  const rows=coverageRows(names,{at:'2026-12-25T00:00:00Z',feeds:[
    {country:'KR',source:'부산신문',status:'ok',count:7},
    {country:'KR',source:'경기신문',status:'timeout',count:0}
  ]});
  assert.deepEqual(rows.map(r=>r.publisher?.region),[undefined,'부산','전국','경기']);
  assert.deepEqual(rows.map(collectionLabel),['미등록','제목 7건','확인 기록 없음','시간 초과']);
});

test('CSV handles pasted quotes and formula prefixes and separates collection from rights',()=>{
  const csv=coverageCsv(coverageRows(['=1+2','＋3','a"b','SBS']));
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\'=1+2"')&&csv.includes('"\'＋3"')&&csv.includes('"a""b"'));
  assert.ok(csv.includes('확인 기록 없음')&&csv.includes('상업적 사용 사전 문의'));
});
