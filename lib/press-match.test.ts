import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Article } from './foreign-monitor';
import {
  evidenceCsv, parseCriteria, scoreRows, screen, selectedRow,
  type Choice, type Corpus, type Screened,
} from './press-match';
import { retainRows } from './press-service';

const profile = parseCriteria({
  name: ' 서울시 ', keywords: ['Seoul', ' 서울 ', '서울', 'US'], topics: ['교통'],
  exclusions: ['Seoul BBQ'], alerts: ['evacuation'],
});
const at = '2026-12-30T01:00:00Z';
function article(title: string, id = '1'): Article {
  return {title, url: 'https://example.org/' + id, country: '', sourceCountry: 'JP',
    source: 'Test', snippet: '', publicationDatetime: at, language: 'en'};
}
function score(item: Article): Screened {
  return scoreRows(profile, [item], new Map(), 'test', [], at)[0];
}
function decision(choice: Choice) {
  return {choice, at, reviewer: '담당자', reason: '원문 대조'};
}

test('criteria normalize, deduplicate and reject invalid or unbounded queries', () => {
  assert.equal(profile.name, '서울시');
  assert.deepEqual(profile.keywords, ['Seoul', '서울', 'US']);
  assert.throws(() => parseCriteria({...profile, keywords: [], topics: []}));
  assert.throws(() => parseCriteria({...profile, alerts: ['x\ny']}));
  assert.throws(() => parseCriteria({...profile, keywords: Array(61).fill('test')}));
});

test('matches multilingual text in titles or snippets while respecting short Latin boundaries', () => {
  const classify = (title: string, snippet='') => screen(profile, {...article(title), snippet}, new Map());
  assert.equal(classify('ＳＥＯＵＬ transit').hit, 'Seoul');
  assert.equal(classify('교통', '서울시에서 발표').hit, '서울');
  assert.equal(classify('Industrial news').hit, '');
  assert.equal(classify('New US policy').hit, 'US');
  assert.equal(classify('Seoul BBQ opens').kind, 'exclude');
  assert.equal(classify('Seoul BBQ evacuation').kind, 'review');
  assert.equal(classify('Seoul evacuation').urgent, 'evacuation');
  assert.equal(classify('Paris evacuation').urgent, '');
});

test('semantic candidates are independent of keywords and never auto-approved', () => {
  const item = article('The capital introduces a commuter pass');
  const classify = (similarity: number) => screen(profile, item,
    new Map([[item.title, [1,0]], ['교통', [similarity, Math.sqrt(1 - similarity ** 2)]]]));
  assert.equal(classify(.56).kind, 'candidate');
  assert.equal(classify(.39).kind, 'review');
  assert.equal(classify(.38).kind, 'exclude');
  assert.equal(classify(.8).hit, '');
  assert.equal(classify(.8).topic, '교통');
  assert.equal(selectedRow(score(article('Seoul rail fares'))), false);
});

test('follow and mute apply to similar stories until reset, without matching their own URL', () => {
  const prior = score(article('Transport changes', 'prior'));
  const next = article('Metro changes');
  const keyword = article('Seoul train disruptions');
  const corpus: Corpus = new Map([[prior.article.title,[1,0]], [next.title,[.8,.6]], [keyword.title,[.8,.6]]]);
  prior.decisions.push(decision('follow'));
  assert.equal(screen(profile, next, corpus, [prior]).kind, 'candidate');
  assert.equal(screen(profile, prior.article, corpus, [prior]).learned, '');
  assert.equal(selectedRow(prior), true);
  prior.decisions.push(decision('mute'));
  assert.equal(screen(profile, keyword, corpus, [prior]).kind, 'exclude');
  assert.equal(selectedRow(prior), false);
  prior.decisions.push(decision('reset'));
  assert.equal(screen(profile, keyword, corpus, [prior]).kind, 'candidate');
  assert.equal(screen(profile, next, corpus, [prior]).kind, 'exclude');
});

test('retention strips excerpts, preserves decisions and does not extend first-seen time', () => {
  const fresh = score({...article('Seoul report'), snippet: 'do not save'});
  const reviewed = retainRows([fresh], []).rows[0];
  assert.equal(reviewed.article.snippet, '');
  assert.equal(fresh.article.snippet, 'do not save');
  const refresh = {...fresh, at:'2026-12-31T01:00:00Z'};
  assert.equal(retainRows([refresh],[reviewed]).rows[0].at, at);
  reviewed.decisions.push(decision('exclude'));
  const many = Array.from({length:205}, (_,i) => score(article('Seoul policy', 'new'+i)));
  const result = retainRows([refresh, ...many], [reviewed]);
  assert.equal(result.trimmed, true);
  assert.equal(result.rows.length, 200);
  assert.deepEqual(result.rows.filter(r => r.article.url === fresh.article.url), [reviewed]);
  const misses = many.map(row => score({...row.article, title:'Paris'}));
  const sample = retainRows(misses, []).rows;
  assert.equal(new Set(sample.map(r => r.article.url)).size, 5);
});

test('evidence CSV escapes formula cells and newlines, keeps every review, omits article text', () => {
  const row = score({...article('Seoul report'), snippet:'private excerpt', source:'\t=TEST()'});
  row.decisions.push({...decision('priority'), reviewer:'@name', reason:'a,"b"\nc'}, decision('reset'));
  const csv = evidenceCsv({id:'x', criteria:{...profile,name:'＋TEST'}, auto:false, input:'news', revision:2, rows:[row]});
  assert.equal(csv.split('\r\n').length, 3);
  for (const value of ["' =TEST()", "'@name", "'＋TEST", 'a,""b"" c', '긴급', '판정 취소']) assert.ok(csv.includes(value));
  assert.ok(!csv.includes('private excerpt') && !csv.includes('Seoul report'));
});
