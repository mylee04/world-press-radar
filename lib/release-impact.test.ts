import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnalysisHit, AnalysisReport } from './press-analysis';
import { agencyComparison, elapsed, releaseCsv, releaseImpact } from './release-impact';

const start = Date.parse('2026-12-30T00:00:00Z');
function hit(source:string, relevant:AnalysisHit['relevant'], minutes:number):AnalysisHit {
  const at = new Date(start+minutes*60_000).toISOString();
  return {profile:'내부 프로필',profileId:'one',score:0.61,terms:['안전'],relevant,
    row:{at,model:'test',rule:'kr-1',decisions:[],
      article:{title:'전통시장 보행로 개선 사업 착수 안내',url:'https://example.org/'+minutes,
        language:'ko',publicationDatetime:at,source,sourceCountry:'KR',country:'KR',snippet:''},
      match:{kind:'candidate',hit:'',against:'',urgent:'',similarity:null,topic:'',learned:'',tone:'미판정'}}};
}
function release(agency:string,hits:AnalysisHit[]):AnalysisReport {
  return {id:agency,name:'보도자료',agency,kind:'release',start,end:start+48*3_600_000,hits};
}

test('confirmed and pending outlets never overlap and rejected stories do not affect pickup', () => {
  const report = release('시청',[hit('매체 A','candidate',2),hit('매체A','confirmed',30),
    hit('매체B','confirmed',60),hit('매체C','candidate',3),hit('매체D','rejected',1)]);
  const item = releaseImpact(report);
  assert.deepEqual(item.outlets,{confirmed:['매체A','매체B'],pending:['매체C']});
  assert.equal(item.verified.length,2);
  assert.equal(item.groups,1);
  assert.equal(item.candidates.length,2);
  assert.equal(item.first,30*60_000);
  report.hits[1].relevant = 'candidate';
  const reset = releaseImpact(report);
  assert.equal(reset.outlets.confirmed.length,1);
  assert.equal(reset.outlets.pending.length,2);
  assert.equal(reset.first,60*60_000);
});

test('only zoned publication times in the window determine lag bands', () => {
  const hits = [-1,0,60,360,1440,2880,9].map(minutes => hit('','confirmed',minutes));
  hits[6].row.article.publicationDatetime = '2026-12-30T00:09:00';
  const item = releaseImpact(release('시청',hits));
  assert.deepEqual(item.bands.map(b => b.count),[1,1,1,1]);
  assert.equal(item.untimed,3);
  assert.equal(item.outlets.confirmed.length,0);
  assert.equal(elapsed(item.first),'1분 미만');
  assert.equal(elapsed(90_060_000),'1일 1시간 1분');
});

test('agency summaries count each outlet once and calculate median across timed releases only', () => {
  const items = [release('시청',[hit('가','confirmed',60)]),release('시 청',[hit('가','confirmed',120)]),
    release('시청',[hit('가','candidate',3)]),release('구청',[])].map(releaseImpact);
  const [city,district] = agencyComparison(items);
  assert.equal(city.records.length,3);
  assert.equal(city.picked,2);
  assert.equal(city.median,90*60_000);
  assert.deepEqual(city.outlets,{confirmed:['가'],pending:[]});
  assert.equal(district.median,null);
});

test('aggregate CSV labels the demo, neutralizes formula cells and omits article evidence', () => {
  const item = releaseImpact(release('＝1+2',[hit('테스트','confirmed',60)]));
  item.report.name = '문구 "인용"\n둘째 줄';
  const csv = releaseCsv([item],true);
  assert.match(csv,/가상 예시/);
  assert.match(csv,/'＝1\+2/);
  assert.match(csv,/문구 ""인용"" 둘째 줄/);
  assert.equal(csv.split('\n').length,2);
  assert.doesNotMatch(csv,/example.org|전통시장|내부 프로필/);
});
