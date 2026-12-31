import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agenciesFor, allTenderNames, coverageRows, coverageCsv, collectionLabel, needsCollectionCheck, requiredNames } from './domestic-coverage';
import { brandKey, domesticPublishers, regionalCount, regions } from './domestic-publishers';
import { tenders } from "./domestic-tenders";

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

test('tender presets retain the official lists including unregistered names',()=>{
  const counts=new Map([['인천 남동구',28],['파주시',36],['고양시',87]]);
  assert.equal(tenders.length,counts.size);
  for(const t of tenders) {
    assert.equal(new URL(t.url).hostname,'www.g2b.go.kr');
    assert.equal(t.names.length,counts.get(t.agency));
    assert.deepEqual(requiredNames(t.names.join('\n')),t.names);
  }
  const rows=coverageRows(tenders[0].names);
  assert.equal(rows.find(r=>r.requested==='전국매일')?.publisher,undefined);
  assert.equal(rows.find(r=>r.requested==='경인일보')?.publisher?.region,'경기');
});

test('combined tender review keeps separate legal and editorial names out of exact results',()=>{
  assert.equal(allTenderNames.length,94);
  assert.equal(agenciesFor('도민 일보').length,3);
  assert.ok(coverageRows(allTenderNames).every(r=>r.publisher||r.followup));
  const [alias,online,weekly,unknown]=coverageRows(['경기매일신문','일요서울i','일요서울','없는매체']);
  assert.equal(alias.publisher,undefined);
  assert.equal(alias.followup?.related,'경기매일');
  assert.equal(online.publisher?.source,'일요서울i');
  assert.equal(weekly.publisher,undefined);
  assert.equal(unknown.followup,undefined);
  assert.ok(coverageCsv([alias]).includes('법인명과 제호'));
});

test('collection checks and CSV identify gaps even when the feed returned titles',()=>{
  const common={country:'KR',status:'ok'};
  const rows=coverageRows(['경기신문','KBS','SBS','부산신문','가상미등록'],{at:'2026-12-31T00:00:00Z',feeds:[
    {...common,source:'경기신문',count:30,gap:true},
    {...common,source:'KBS',count:300,overflow:21},
    {...common,source:'SBS',count:0},
    {...common,source:'부산신문',count:6},
  ]});
  assert.deepEqual(rows.map(needsCollectionCheck),[true,true,true,false,false]);
  const csv=coverageCsv(rows);
  assert.match(csv,/제목 30건 · 누락 가능/);
  assert.match(csv,/제목 300건 · 상한 초과 21건/);
});
