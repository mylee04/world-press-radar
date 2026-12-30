import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pressInsights } from './press-insights';
import type { Screened } from './press-match';

const at = '2026-12-30T01:00:00Z';
function item(id: string, title = '시내 버스 노선 개편에 주민 의견 접수'): Screened {
  return {
    article: { url: 'https://example.org/' + id, title, language: 'ko', publicationDatetime: at,
      source: id, sourceCountry: 'KR', country: 'KR', snippet: '외부 미제공' },
    model: 'keyword-only', rule: 'kr-1', at, decisions: [],
    match: { kind: 'candidate', hit: '시내', context: '', against: '', learned: '', urgent: '',
      tone: '미판정', topic: '', similarity: null },
  };
}

test('one bundle preserves signals from other outlets and selects an actionable source', () => {
  const first = item('a'), second = item('b'), priority = item('c', '예산 심의');
  second.match.hit = '';
  second.match.urgent = '개편';
  second.model = 'test';
  second.match.tone = '부정 가능성';
  priority.decisions.push({choice: 'priority', at, reviewer: '검수자', reason: ''});
  const data = pressInsights([first, second, priority], true);
  assert.equal(data.stories.length, 2);
  assert.equal(data.stories[0].lead.row, priority);
  assert.equal(data.stories[1].lead.row, second);
  assert.equal(data.stories[1].items.length, 2);
  assert.equal(data.stories[1].topic, '교통·도로');
  assert.deepEqual([data.mentions,data.alerts,data.priority,data.assessed,data.negative], [2,1,1,1,1]);
  assert.match(data.draft, /가상 예시/);
  assert.doesNotMatch(data.draft, /외부 미제공|시내 버스|https/);
});

test('topic evidence requires a strong match from an actual model', () => {
  const row = item('1', '하반기 신청 접수 시작');
  Object.assign(row.match, {topic:'생활 지원', similarity:0.9, tone:'부정 가능성', kind:'review'});
  const rules = pressInsights([row]);
  assert.equal(rules.assessed, 0);
  assert.equal(rules.negative, 0);
  assert.equal(rules.stories[0].topic, '미분류');
  row.model = 'test';
  row.match.similarity = 0.55;
  assert.equal(pressInsights([row]).stories[0].topic, '미분류');
  row.match.similarity = 0.56;
  const group = pressInsights([row]).stories[0];
  assert.equal(group.topic, '생활 지원');
  assert.equal(group.lead.confidence, '확인 필요');
  assert.match(group.lead.basis, /0\.56/);
  assert.deepEqual(pressInsights([]).topics, []);
});
