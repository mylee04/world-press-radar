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
