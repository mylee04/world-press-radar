'use client';

import { useState } from 'react';
import benchmark from '@/data/foreign-seoul-benchmark.json';
import predictions from '@/data/foreign-seoul-predictions.json';
import { languageNames } from '@/lib/foreign-monitor';

// These cases have no article IDs or URLs and never enter a customer's review queue.
const cases = benchmark.cases.map((item, i) => {
  const match = predictions.rows[i];
  return { ...item, match, direct: !!match.hit, selected: match.kind !== 'exclude' };
});
type Example = typeof cases[number];
const languages = [...new Set(cases.map(item => item.language))];
const pageSize = 5;
const filters = {
  indirect: '간접 언급',
  mismatch: '오탐·누락',
  alert: '긴급 기사',
  all: '전체',
};
type Filter = keyof typeof filters;

function inFilter(row: Example, filter: Filter) {
  if (filter === 'indirect') return row.expected && row.selected && !row.direct;
  if (filter === 'mismatch') return row.expected !== row.selected;
  if (filter === 'alert') return row.urgent;
  return true;
}

function score(rows: Example[], key: 'direct' | 'selected') {
  const picked = rows.filter(r => r[key]);
  const tp = picked.filter(r => r.expected).length;
  const fp = picked.length - tp;
  const fn = rows.filter(r => r.expected && !r[key]).length;
  const urgent = picked.filter(r => r.urgent).length;
  return {tp, fp, fn, urgent};
}

function ratio(n: number, total: number) {
  return total ? (100 * n / total).toFixed(1) + '%' : '해당 없음';
}

function ExampleRow({ item }: { item: Example }) {
  const {match, expected, selected} = item;
  const result = selected ? expected ? '관련 적중' : '오탐' : expected ? '누락' : '무관 적중';
  return <li className="pe-entry">
    <div className="pe-tags">
      <b className={expected === selected ? 'pe-correct' : 'pe-error'}>{result}</b>
      <span>{languageNames[item.language] || item.language}</span>
      <span>정답 {expected ? '관련' : '무관'}{item.urgent && ' · 긴급'}</span>
      <span>확장 판정 {match.kind === 'candidate' ? '관련 후보' : match.kind === 'review' ? '검토 필요' : '제외'}</span>
    </div>
    <h4 lang={item.language}>{item.title}</h4>
    <p>{item.reason}</p>
    <div className="pe-signals">
      <span>검색어 {match.hit || '불일치'}</span>
      <span>의미 유사도 {match.similarity?.toFixed(3) ?? '미계산'}</span>
      {match.against && <span>제외어 {match.against}</span>}
      {match.urgent && <span>주의어 {match.urgent}</span>}
    </div>
    {match.topic && <p className="pe-topic">가장 가까운 주제 · {match.topic}</p>}
  </li>;
}

export function PressEvaluation() {
  const [language, setLanguage] = useState('');
  const [filter, setFilter] = useState<Filter>('indirect');
  const [page, setPage] = useState(0);
  const rows = cases.filter(row => !language || row.language === language);
  const urgent = rows.filter(r => r.urgent).length;
  const expanded = score(rows, 'selected');
  const subset = rows.filter(row => inFilter(row, filter));
  const pageCount = Math.ceil(subset.length / pageSize);

  return <section className="pe-panel" aria-label="서울시 외신 선별 모의 평가" lang="ko">
    <header className="pe-header">
      <h2>서울시 외신 선별 평가</h2>
      <span>가상 기사 {cases.length}건 · {languages.length}개 언어</span>
    </header>
    <p className="pe-intro">사전에 정답을 붙인 가상 제목으로 계산한 결과입니다. 실제 고객 기사에서 측정한 성능과 다를 수 있습니다.</p>
    <div className="pe-metrics">
      <table aria-label="기사 선별 방식별 비교">
        <thead><tr>
          <th scope="col">{language ? languageNames[language] : '전체 언어'} {rows.length}건</th>
          <th scope="col">정밀도</th><th scope="col">재현율</th><th scope="col">관련 적중</th>
          <th scope="col">오탐</th><th scope="col">누락</th><th scope="col">긴급 포착</th>
        </tr></thead>
        <tbody>
          {[score(rows,'direct'),expanded].map(({tp,fp,fn,urgent:found},i) => <tr key={i}>
            <th scope="row">{i ? '검색어 + 의미 + 제외어' : '검색어만'}</th>
            <td>{ratio(tp,tp+fp)}</td><td>{ratio(tp,tp+fn)}</td>
            <td>{tp}건</td><td>{fp}건</td><td>{fn}건</td><td>{found} / {urgent}건</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    <details className="pe-details">
      <summary>판정 근거 보기 · 간접 언급 {rows.filter(r => inFilter(r,'indirect')).length}건, 오탐 {expanded.fp}건, 누락 {expanded.fn}건</summary>
      <p>정밀도는 선별한 기사 중 실제 관련 기사의 비율이고, 재현율은 관련 기사 중 찾아낸 비율입니다. 확장 방식에서는 검토 필요 기사도 포함합니다. 긴급 포착은 긴급 기사 중 선별한 수입니다.</p>
      <p className="pe-method">사전 계산 모델 {predictions.model} · 규칙 {predictions.rule} · 의미 유사도는 정답 확률과 다릅니다.</p>
      <div className="pe-controls">
        <label>평가 언어
          <select value={language} onChange={e => {setLanguage(e.target.value); setPage(0);}}>
            <option value="">전체 언어</option>
            {languages.map(l => <option value={l} key={l}>{languageNames[l] || l}</option>)}
          </select>
        </label>
        <div role="group" aria-label="확장 판정별 가상 기사">
          {(Object.keys(filters) as Filter[]).map(k => <button key={k} type="button"
            aria-pressed={filter === k} onClick={() => {setFilter(k); setPage(0);}}>
            {filters[k]} {rows.filter(row => inFilter(row, k)).length}
          </button>)}
        </div>
      </div>
      <p className="pe-count" aria-live="polite">
        {subset.length ? filters[filter] + ' · ' + (page*pageSize+1) + '~' + Math.min((page+1)*pageSize,subset.length) + ' / ' + subset.length + '건' : '이 조건에 맞는 가상 기사가 없습니다.'}
      </p>
      <ul className="pe-examples">{subset.slice(page*pageSize,(page+1)*pageSize).map(item =>
        <ExampleRow item={item} key={item.title}/>
      )}</ul>
      {pageCount > 1 && <div className="pe-pager">
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>이전</button>
        <span>{page + 1} / {pageCount}</span>
        <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>다음</button>
      </div>}
    </details>
  </section>;
}
