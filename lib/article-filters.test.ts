import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countryFilterName, filterArticles, type ArticleField } from './article-filters';

const news = [
  {source:'A', language:'en', tags:['검색어 일치', '주의 표현']},
  {source:'B', language:'en', tags:['간접 후보']},
  {source:'C', language:'ja', tags:['검색어 일치']},
  {source:'A', language:'ja', tags:['간접 후보']},
];
const fields:ArticleField<typeof news[number]>[] = [
  {id:'source',label:'매체',value:r=>r.source},
  {id:'lang',label:'언어',value:r=>r.language},
  {id:'tag',label:'분류',value:r=>r.tags},
];

test('multi-select uses OR within each field and AND across independent fields', () => {
  const filtered=filterArticles(news,fields,{source:['A','B'],lang:['en']});
  assert.deepEqual(filtered.rows,news.slice(0,2));
  assert.deepEqual(filtered.groups[1].options.map(o=>[o.key,o.count]),[['en',2],['ja',1]]);
  assert.deepEqual(filterArticles(news,fields,{}).rows,news);
});

test('matching multiple labels does not repeat articles or inflate counts', () => {
  const picked=filterArticles(news,fields,{tag:['검색어 일치','주의 표현']});
  assert.deepEqual(picked.rows,[news[0],news[2]]);
  assert.equal(picked.groups[0].options.find(o=>o.key==='A')?.count,1);
});

test('choices remain removable when results are empty or replaced', () => {
  const empty=filterArticles(news,fields,{source:['B'],lang:['ja']});
  assert.equal(empty.rows.length,0);
  assert.equal(empty.groups[0].options.find(o=>o.key==='A')?.count,1);
  const missing=filterArticles(news.slice(1,2),fields,{source:['past']},news);
  assert.deepEqual(missing.rows,[]);
  assert.equal(missing.groups[0].options.find(o=>o.key==='past')?.count,0);
  assert.equal(missing.groups[0].options.find(o=>o.key==='C')?.count,0);
});

test('visible-queue counts can be restricted without losing a selected article in another queue', () => {
  const result=filterArticles(news,fields,{source:['A']},news,r=>r.language==='ja');
  assert.deepEqual(result.rows,[news[0],news[3]]);
  assert.equal(result.groups[0].options.find(o=>o.key==='A')?.count,1);
});

test('country codes and names share the same option', () => {
  assert.equal(countryFilterName('US'),'미국');
  assert.equal(countryFilterName('United States'),'미국');
  assert.equal(countryFilterName('일본'),countryFilterName('JP'));
  assert.equal(countryFilterName('unknown'),'미확인');
});
