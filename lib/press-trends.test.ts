import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Screened, Choice } from './press-match';
import { pruneTrend, trendView, updateTrend, type TrendWatch } from './press-trends';

const day = 86_400_000;
const now = Date.parse('2026-12-30T15:00:00Z');
const iso = (time:number) => new Date(time).toISOString();
function profile():TrendWatch {
  return {id:'one', input:'kr', criteria:{name:'시정',keywords:['군포시'],topics:[],alerts:[],exclusions:[]},
    rows:[],revision:1,auto:true};
}
function row(id:string, at=now):Screened {
  return {
    at:iso(at), model:'test', rule:'kr-1', decisions:[],
    article:{title:'개별 기사 제목',url:'https://example.org/private/'+id,source:'출처',language:'ko',
      publicationDatetime:iso(at-day),sourceCountry:'KR',country:'KR',snippet:'본문 일부'},
    match:{kind:'candidate',hit:'군포시',against:'',urgent:'반발',similarity:null,topic:'',learned:'',tone:'부정 가능성'},
  };
}
function decide(r:Screened, choice:Choice) {
  r.decisions.push({choice,at:iso(now),reviewer:'검수 담당',reason:'내부 정보'});
}
function scan(w:TrendWatch, at=now, partial=false) {
  w.scan = {at:iso(at), model:'test', partial, matched:w.rows.length, input:w.rows.length,excluded:0,feeds:[]};
}

test('counts a URL once on first KST observation and revises the original day on decisions', () => {
  const w = profile();
  const a = row('a',now-1);
  const b = row('b');
  b.model = 'keyword-only';
  b.match.urgent = '';
  w.rows = [b,a,row('a')];
  scan(w);
  updateTrend(w,now);
  updateTrend(w,now);
  const before = trendView(w,now).week.current;
  assert.equal(before.to,'2026-12-31');
  assert.deepEqual(before.daily.map(d => d?.articles ?? null),[null,null,null,null,null,1,1]);
  assert.deepEqual([before.articles,before.mentions,before.assessed,before.negative,before.alerts],[2,2,1,1,1]);
  decide(a,'exclude');
  decide(b,'priority');
  updateTrend(w,now);
  const current = trendView(w,now).week.current;
  assert.deepEqual([current.articles,current.assessed,current.selected,current.alerts],[1,0,1,1]);
  assert.equal(current.daily[5]?.articles,0);
  decide(a,'reset');
  updateTrend(w,now);
  assert.equal(trendView(w,now).week.current.articles,2);
  assert.doesNotMatch(JSON.stringify([w.trend,trendView(w,now)]),/example|개별 기사|검수 담당|내부 정보|군포시|본문 일부/);
});

test('distinguishes successful empty days, unseen days and partial scans in both rolling windows', () => {
  const w = profile();
  for (const age of [59,30,29,14,13,7,6,1,0]) {
    const at = now-age*day;
    w.rows = age ? [row(String(age),at)] : [];
    scan(w,at,age===6);
    updateTrend(w,at);
  }
  const {week,month} = trendView(w,now);
  assert.equal(week.current.articles,2);
  assert.equal(week.current.observed,3);
  assert.equal(week.current.missing,4);
  assert.equal(week.current.partial,1);
  assert.equal(week.current.daily.at(-1)?.articles,0);
  assert.equal(week.previous.articles,2);
  assert.equal(month.current.articles,6);
  assert.equal(month.previous.articles,2);
  assert.equal(pruneTrend(w,now+day),true);
  assert.equal(w.trend?.length,8);
  assert.equal(trendView(w,now+day).month.previous.articles,2);
  assert.equal(pruneTrend(w,now+61*day),true);
  assert.equal(w.trend?.length,0);
});

test('a 200-row queue rotation preserves earlier same-day counts and later decisions', () => {
  const w = profile();
  w.rows = Array.from({length:200},(_,i) => row(String(i)));
  scan(w);
  updateTrend(w,now);
  const old = w.rows;
  w.rows = [row('next',now+1),...old.slice(1)];
  w.trimmed = true;
  scan(w,now+1);
  updateTrend(w,now+1,old);
  updateTrend(w,now+1,w.rows);
  const current = trendView(w,now+1).week.current;
  assert.equal(current.articles,201);
  assert.equal(current.limited,1);
  decide(w.rows[1],'mute');
  updateTrend(w,now+1);
  assert.equal(trendView(w,now+1).week.current.articles,200);
  w.rows = [w.rows[0]];
  scan(w,now+7*day);
  updateTrend(w,now+7*day);
  assert.equal(trendView(w,now+7*day).week.previous.articles,200);
});

test('read-only local fallback ignores unreviewed exclusions and retains manual restorations', () => {
  const w = profile();
  const a = row('a');
  a.match.kind = 'exclude';
  w.rows = [a];
  scan(w);
  assert.equal(trendView(w,now).month.current.articles,0);
  decide(a,'include');
  assert.equal(trendView(w,now).month.current.articles,1);
  assert.equal(w.trend,undefined);
  w.input = 'rss';
  updateTrend(w,now);
  assert.equal(w.trend,undefined);
});
