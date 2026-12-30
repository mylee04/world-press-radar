import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { canonicalArticleUrl, groupForeignStories } from './foreign-stories';

function article(id: number, hour = id, title = 'Seoul opens a new overnight bus route to the airport') {
  return {
    id,
    url: `https://news.example/${id}`,
    publicationDatetime: new Date(Date.UTC(2026, 0, 1, hour)).toISOString(),
    language: 'en',
    title,
  };
}

test('URL identity keeps content selectors, drops only known tracking and rejects unsafe links', () => {
  assert.equal(
    canonicalArticleUrl('https://NEWS.example:443/item/?ref=z&fbclid=4&output=1&UtM_Source=a&id=1&id=2&utm_section=uk#/b'),
    'https://news.example/item/?id=1&id=2&output=1&ref=z&utm_section=uk#/b'
  );
  for (const invalid of ['javascript:void(0)', 'data:,hi', 'https://user:pw@example.org/', '/news', '']) {
    assert.equal(canonicalArticleUrl(invalid), '');
  }
});

test('matching URL or headline preserves original citations and sorts by the latest group member', () => {
  const first = article(1);
  const copy = { ...article(2, 2, 'UPDATE 1-SEOUL opens a new overnight bus route to the airport | Reuters'), language: 'en-GB' };
  const later = { ...article(3, 6, 'Edited headline'), url: copy.url + '?utm_campaign=abc' };
  const other = article(4, 4, 'Unrelated report');
  const inputs = Object.freeze([later, other, first, copy]);
  const groups = groupForeignStories(inputs);
  assert.deepEqual(groups, [
    { lead: first, members: [first, copy, later], reason: 'mixed' },
    { lead: other, members: [other], reason: 'single' },
  ]);
  assert.equal(groups[0].members[2], later);
  assert.deepEqual(groupForeignStories([...inputs].reverse()), groups);
  assert.equal(groupForeignStories([copy, later])[0].reason, 'url');
});

test('headline candidates allow CJK punctuation, anchor the 24h window and respect language codes', () => {
  const title = '首爾市推出往返機場的深夜巴士路線';
  const first = { ...article(1, 0, title), language: 'zh-Hant' };
  const copy = { ...article(2, 24, title + '。'), language: 'zh' };
  const tomorrow = { ...article(3, 25, title), language: 'zh' };
  const different = { ...article(4, 2, title), language: 'ja' };
  const groups = groupForeignStories([different, copy, tomorrow, first]);
  assert.deepEqual(groups.map(g => g.members.map(m => m.id)), [[3], [1, 2], [4]]);
  assert.equal(groups[1].reason, 'headline');
});

test('short titles, opposing claims, changed numbers and unzoned times do not link distinct URLs', () => {
  const rows = [
    article(1, 1, 'Breaking news'), article(2, 2, 'Breaking news'),
    article(3, 3, 'Seoul will expand the programme by 3.5%'),
    article(4, 4, 'Seoul will expand the programme by 35%'),
    article(5, 5, 'Seoul will not expand the programme by 35%'),
    article(6, 6, 'Seoul will expand the programme by 35%?'),
    article(7), { ...article(8), publicationDatetime: '2026-01-01T07:05:00' },
    { ...article(9), url: '' }, { ...article(10), url: '' },
  ];
  assert.equal(groupForeignStories(rows).length, rows.length);
});

test('stable tie breaks and unparseable dates still retain every row', () => {
  const first = article(1, 0);
  const also = { ...article(2), publicationDatetime: '2026-01-01T09:00:00+09:00' };
  const invalid = { ...article(3), publicationDatetime: 'invalid' };
  const unsorted = [invalid, also, first];
  assert.deepEqual(groupForeignStories(unsorted).map(g => g.members), [[first, also], [invalid]]);
  assert.deepEqual(groupForeignStories([]), []);
});
