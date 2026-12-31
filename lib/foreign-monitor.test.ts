import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleBatch } from './foreign-demo';
import {
  approve, approved, csvReport, readBatch, readEntry, reportRows, revise,
  selectEntries, storyGroups, workCopy,
} from './foreign-monitor';
import { apiSearch } from './foreign-query';

const source = {
  sourceCountry: 'United States', country: 'South Korea', source: 'Press',
  language: 'en', title: 'Seoul opens a new bus route to the city center',
  url: 'https://example.org/one', publicationDatetime: '2026-12-29T15:00:00Z',
  snippet: 'Private excerpt',
};
const filter = {from: '2026-12-30', to: '2026-12-30', keywords: 'ソウル,Seoul', foreignOnly: true, publisher: '', lang: ''};

test('foreign publisher with Korean subject stays in scope across the KST date boundary', () => {
  const response = readBatch([{items: [
    source, {...source, url:'https://example.com', sourceCountry:'South Korea'},
    {...source, url:'https://example.net', publicationDatetime:'2026-12-29T14:59:59Z'},
  ]}]);
  assert.deepEqual(selectEntries(response.entries,filter).map(x => x.article.url), [source.url]);
  const query = new URL(apiSearch(filter, 100), 'https://example.org');
  assert.equal(query.pathname, '/api/customer/news/');
  assert.deepEqual(query.searchParams.getAll('keyword'), ['ソウル','Seoul']);
  assert.equal(query.searchParams.get('publication_from'), source.publicationDatetime.replace('Z','.000Z'));
  assert.equal(query.searchParams.get('offset'), '100');
  assert.equal(query.searchParams.get('view'), 'monitor');
  assert.throws(() => apiSearch({...filter,keywords:','},0));
  const chosen = selectEntries(sampleBatch().entries, {...filter,keywords:''});
  assert.equal(chosen.length, 11);
  assert.equal(storyGroups(chosen).length, 10);
});

test('report isolates approved entries, escapes formulas and excludes private fields', () => {
  const initial = readEntry({...source,source:' =A1'})!;
  const second = readEntry({...source,source:'Unapproved',url:'https://example.org/two'})!;
  const draft = revise(initial,{reviewer:'검수',summary:'@보고, "안내"',basis:'Internal basis'});
  assert.throws(() => approve(draft));
  const checked = approve(revise(draft,{rights:true}));
  assert.equal(approved(checked),true);
  const csv = csvReport([checked,second],false,false);
  assert.equal(reportRows([checked,second],false,false)[0].count,1);
  assert.ok(!/Unapproved|Private excerpt|Internal basis|example.org\/two/.test(csv));
  assert.ok(csv.includes("'=A1") && csv.includes(`'@보고, ""안내""`));
  assert.equal(approved(revise(checked,{summary:'새 내용'})),false);
  assert.equal(revise(checked,{lang:'fr'}).review.rights,false);
  const restored = readBatch([JSON.parse(workCopy({entries:[checked],demo:false,partial:false,skipped:0}))]).entries[0];
  assert.equal(restored.review.rights,false);
  assert.equal(restored.review.summary,draft.review.summary);
  assert.equal(approved(restored),false);
});

test('imports ignore forged review state and unsafe links, incomplete batches stay marked', () => {
  const page = readBatch([{items:[source, source, {...source,url:'javascript:alert(1)'}, {...source,url:'https://x:y@example.org'}]}]);
  assert.equal(page.entries.length,1);
  assert.equal(page.skipped,2);
  assert.equal(page.partial,true);
  const legacy = readBatch([{format:'wpm-review-1',items:[{...source,rights:true,approvedAt:'now',summary:'요약'}]}]);
  assert.equal(legacy.entries[0].review.summary,'요약');
  assert.equal(legacy.entries[0].review.rights,false);
  assert.throws(() => readBatch([{items:[],storage:'disabled'}]));
});
