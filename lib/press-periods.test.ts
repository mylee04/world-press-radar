import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dayMs,createStudy,collectStudy,pruneStudies,type StudyWatch} from './press-analysis';
import {bounds,periodDays,periodReport,periodView,periodCsv,startPeriod} from './press-periods';
import {scoreRows} from './press-match';

const start=Date.parse('2027-12-31T23:00:00+09:00');
const now=start+2*3600000;
function sample(){
  const s=createStudy({kind:'release',agency:'가상 기관',name:'비공개 자료 제목',aliases:[],profiles:['one'],
    start,end:start+dayMs},['one'],now,'study1');
  const w:StudyWatch={id:'one',criteria:{name:'기관',keywords:['자료'],topics:[],alerts:[],exclusions:[]},
    auto:false,input:'kr',rows:[],revision:1,studies:[s]};
  const rows=scoreRows(w.criteria,['KR','France','unknown'].map((sourceCountry,i)=>({
    title:s.name,source:'시험 매체',url:'https://example.invalid/'+i,language:'ko',country:'KR',sourceCountry,
    snippet:'비공개 설명',publicationDatetime:new Date(start+(i+1)*3600000-3600000).toISOString(),
  })),new Map(),'fixture',[],new Date(now).toISOString());
  collectStudy(s,w,rows,new Map(),now,now);
  for(const h of s.hits){
    h.relevant='confirmed';h.reviewer='비공개 검수자';h.reviewedAt=now;
  }
  const r=startPeriod(s,now);
  w.periods=[r];
  return {w,s,r};
}

test('calendar boundaries use KST including leap day, quarters, half years and midnight',()=>{
  assert.equal(bounds('2028-02','month').last,'2028-02-29');
  assert.equal(bounds('2027-05','quarter').from,'2027-04-01');
  assert.equal(bounds('2027-09','half').last,'2027-12-31');
  assert.throws(()=>bounds('2027-13','year'));
  const {s,r}=sample();
  const active=periodView(r,s);
  assert.equal(r.days.length,0);
  const dec=periodReport([active],'2027-01','year',now);
  assert.deepEqual(dec.total.countries,{KR:1});
  const jan=periodReport([active],'2028-01','month',now);
  assert.deepEqual(jan.total.countries,{FR:1,ZZ:1});
  assert.equal(jan.daily.length,1);
  assert.equal(periodReport([active],'2028-04','quarter',now).items.length,0);
  const csv=periodCsv(jan,'=unsafe',true);
  assert.ok(csv.includes("'=unsafe")&&csv.includes('가상 예시'));
  assert.doesNotMatch(csv,/비공개|example.invalid|시험 매체/);
});

test('live verdict changes, staggered expiry, no double count or article data, final purge',()=>{
  const {w,s,r}=sample();
  const h=s.hits.find(h=>h.row.article.sourceCountry==='France')!;
  h.relevant='rejected';
  h.row.at=new Date(now+1000).toISOString();
  s.hits.find(h=>h.row.article.sourceCountry==='unknown')!.relevant='candidate';
  const at=now+7*dayMs;
  const view=()=>periodReport([periodView(r,s)],'2028-01','month',at).total;
  assert.equal(view().confirmed,0);
  assert.equal(view().rejected,1);
  assert.equal(pruneStudies([w],at),true);
  assert.equal(pruneStudies([w],at),false);
  assert.equal(s.hits.length,1);
  assert.equal(view().pending,1);
  assert.equal(pruneStudies([w],at+2000),true);
  assert.equal(pruneStudies([w],s.end+7*dayMs),true);
  assert.equal(w.studies!.length,0);
  assert.equal(view().rejected,1);
  assert.equal(view().pending,1);
  assert.equal(r.days.reduce((n,d)=>n+d.confirmed,0),1);
  assert.doesNotMatch(JSON.stringify(w.periods),/비공개|example.invalid|시험 매체|reviewer|title|snippet/);
  pruneStudies([w],s.end+periodDays*dayMs);
  assert.equal(w.periods!.length,0);
});

test('a deleted input profile removes linked statistics and a dormant server freezes once',()=>{
  const {w,s,r}=sample();
  pruneStudies([w],now+100*dayMs);
  assert.equal(w.studies?.length,0);
  assert.equal(r.days.reduce((n,d)=>n+d.confirmed,0),3);
  r.profiles.push('missing');
  pruneStudies([w],s.end+101*dayMs);
  assert.equal(w.periods?.length,0);
});
