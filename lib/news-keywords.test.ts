import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { parseNewsKeywords, toKeywordPattern } from './news-keywords';
import { readNewsArticlesForApiWithDeps } from './news-read-store';

test('repeated keywords keep Unicode, spaces and commas, without enabling LIKE wildcards', () => {
  const query = new URLSearchParams('q=existing&keyword=서울&keyword=+New+York,+NY+&keyword=서울&keyword=ソウル');
  assert.deepEqual(parseNewsKeywords(query), ['서울', 'New York, NY', 'ソウル']);
  assert.deepEqual(parseNewsKeywords(new URLSearchParams('q=existing')), []);
  assert.equal(toKeywordPattern('10%_A\\B'), '%10\\%\\_A\\\\B%');
});

test('invalid terms or batches cannot degrade to an unfiltered request', () => {
  const params = new URLSearchParams();
  for (const term of ['', ' ', '\0', '市'.repeat(81)]) {
    assert.equal(parseNewsKeywords(new URLSearchParams({ keyword: term })), null);
  }
  for (let i = 0; i < 30; i++) params.append('keyword', '𠮷'.repeat(80));
  assert.deepEqual(parseNewsKeywords(params), ['𠮷'.repeat(80)]);
  params.append('keyword', 'extra');
  assert.equal(parseNewsKeywords(params), null);
});

test('articles and totals share keyword and scope predicates, keeping publisher geography distinct', async () => {
  const sql: Array<{ text: string; values: unknown[] }> = [];
  const query = async (text: string, values: unknown[]) => {
    if (!values) return { rows: [] };
    sql.push({ text, values });
    if (text.includes('total_count')) return { rows: [{ total_count: '3' }] };
    return { rows: [' United States ', null, 'JP'].map((source_country, i) => ({
      id: String(i), title: '서울 news', source: 'wire', country: 'Korea', source_country,
      url: 'https://news.example/' + i, created_at: '2026-12-30T00:00:00Z'
    })) };
  };
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const result = await readNewsArticlesForApiWithDeps({
    getPool: () => pool, ensureSchema: async () => {}, poolDisabledReason: '',
    apiSnippetMaxChars: 120, newsApiMaxFutureMinutes: 5, validNewsSectionList: [],
    customerVisibleTitleQualitySql: 'true', buildCustomerVisibleTitleQualitySql: () => 'true',
    normalizeStoredSectionValue: () => 'others',
  }, { sourceNames: ['wire'], countries: ['Korea'], q: 'existing', keywords: ['서울', '100%'], limit: 2 });

  assert.equal(sql.length, 2);
  for (const { text, values } of sql) {
    assert.match(text, /and e.source = any/);
    assert.match(text, /and e.country = any/);
    assert.match(text, /and \(\s*e.title_original ilike any\(\$\d+::text\[\]\)\s*or e.snippet_original ilike any\(\$\d+::text\[\]\)\s*\)/);
    assert.deepEqual(values.slice(1, 5), [['wire'], ['Korea'], '%existing%', ['%서울%', '%100\\%%']]);
  }
  assert.equal(result.totalCount, 3);
  assert.equal(result.hasMore, true);
  assert.deepEqual(result.items.map(({ country, sourceCountry }) => [country, sourceCountry]), [
    ['Korea', 'United States'], ['Korea', null],
  ]);
});

test('desk pagination skips the second connection and keeps the extra row out of results', async () => {
  const calls:string[]=[];
  let rows=3, connections=0;
  const pool={
    async connect(){ connections++; throw Error('Unexpected count query'); },
    async query(text:string) {
      calls.push(text);
      return {rows:Array.from({length:rows},(_,i)=>({
        id:String(i),source:'wire',title:'군포시',url:'https://example.org/'+i,
        created_at:'2026-12-30T0'+i+':00:00Z',topics:['교통'],primary_topic:'교통',feed_categories:['지역','지역'],
      }))};
    },
  } as unknown as Pool;
  const run=(keywords:string[],offset=0)=>readNewsArticlesForApiWithDeps({
    getPool:()=>pool,ensureSchema:async()=>{},poolDisabledReason:'',
    apiSnippetMaxChars:120,newsApiMaxFutureMinutes:5,validNewsSectionList:[],
    customerVisibleTitleQualitySql:'true',buildCustomerVisibleTitleQualitySql:()=> 'true',
    normalizeStoredSectionValue:()=> 'others',
  },{monitorView:true,keywords,offset,limit:2,countries:['Korea'],domesticPublishersOnly:true});
  const first=await run(['군포시','금정역 2']);
  assert.match(calls[0],/e.title_original like any/);
  assert.match(calls[0],/e.snippet_original like any/);
  assert.match(calls[0],/lower\(trim\(e.source_country\)\)/);
  assert.match(calls[0],/e.country = any/);
  assert.deepEqual(first.items.map(i=>i.id),['0','1']);
  assert.deepEqual(first.items[0].topics,['교통']);
  assert.deepEqual(first.items[0].sourceCategories,['지역']);
  assert.equal(first.generatedAt,'2026-12-30T01:00:00.000Z');
  assert.deepEqual([first.hasMore,first.totalCount,first.totalCountIsEstimate],[true,3,true]);
  rows=2;
  const last=await run(['서울','Seoul'],2);
  assert.match(calls[1],/e.title_original ilike any/);
  assert.deepEqual([last.hasMore,last.totalCount,last.totalCountIsEstimate],[false,4,false]);
  rows=0;
  const past=await run(['서울'],100);
  assert.deepEqual([past.hasMore,past.totalCountIsEstimate,past.generatedAt],[false,true,null]);
  const empty=await run(['서울']);
  assert.deepEqual([empty.hasMore,empty.totalCount,empty.totalCountIsEstimate],[false,0,false]);
  assert.equal(calls.length,4);
  assert.equal(connections,0);
});
