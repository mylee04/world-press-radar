'use client';

import { useState } from 'react';
import { canonicalArticleUrl } from '@/lib/foreign-stories';
import { pressInsights } from '@/lib/press-insights';
import type { Screened } from '@/lib/press-match';

type Evidence = ReturnType<typeof pressInsights>['stories'][number]['lead'];

function Source({ item, demo }: { item: Evidence; demo: boolean }) {
  const { article, match, model } = item.row;
  const evidence = [
    item.priority ? '검수자 긴급 지정' : item.confidence,
    match.hit && '검색어 ‘' + match.hit + '’',
    match.context && '단서 ‘' + match.context + '’',
    match.urgent && '주의 표현 ‘' + match.urgent + '’',
    match.against && '제외 표현 ‘' + match.against + '’',
    item.assessed && '모델 ' + match.tone,
  ].filter(Boolean);
  return <div className="pi-source">
    <strong>{article.source || '매체 미상'}</strong>{' '}
    {!demo && canonicalArticleUrl(article.url)
      ? <a href={article.url} target="_blank" rel="noopener noreferrer">{article.title}</a>
      : article.title}
    <p>{item.topic}{item.basis && ' (' + item.basis + ')'} · {evidence.join(' · ')}</p>
    {item.assessed && <small>논조 분석 · {model}</small>}
  </div>;
}

export function PressInsights({ rows, demo = false }: { rows: Screened[]; demo?: boolean }) {
  const data = pressInsights(rows, demo);
  const [topic, setTopic] = useState('');
  const [copy, setCopy] = useState({ draft: '', message: '' });
  if (!rows.length) return null;
  const active = data.topics.some(([name]) => name === topic) ? topic : '';
  const visible = data.stories.filter(s => !active || s.topic === active);
  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(data.draft);
      setCopy({ draft: data.draft, message: '초안을 복사했습니다.' });
    } catch {
      setCopy({ draft: data.draft, message: '복사가 차단됐습니다. 초안 문장을 선택해 복사하세요.' });
    }
  }
  function renderStory(story: typeof visible[number], index: number) {
    const { lead, items } = story;
    return <li key={lead.row.article.url + index}>
      <div className="pi-rank">{index + 1}</div>
      <div>
        <div className="pi-action">
          {story.priority ? '긴급 지정 · 대응 현황 확인' : story.alert ? '주의 표현의 맥락 확인' :
            story.negative ? '부정적 표현의 대상 확인' : '기관 관련성 확인'}
        </div>
        <Source item={lead} demo={demo}/>
        {items.length > 1 && <details>
          <summary>같은 묶음의 다른 기사 {items.length - 1}건</summary>
          {items.slice(1).map((item,i) => <Source key={i} item={item} demo={demo}/>)}
        </details>}
      </div>
    </li>;
  }
  return <section className="pi-panel" aria-label="국내 보도 분석 초안">
    <div className="fm-line">
      <h2>보도 동향 초안</h2>
      <button type="button" onClick={copyDraft}>초안 복사</button>
      <span role="status">{copy.draft === data.draft && copy.message}</span>
    </div>
    <p className="pi-draft">{data.draft}</p>
    <div className="pi-stats">
      <div>검색어 직접 언급<strong>{data.mentions}개</strong></div>
      <div>주의 표현 일치<strong>{data.alerts}개</strong></div>
      <div>검수자 긴급 지정<strong>{data.priority}개</strong></div>
      <div>모델 추정 부정 가능성<strong>{data.assessed ? data.negative + '개' : '미분석'}</strong></div>
    </div>
    <details className="pi-method">
      <summary>집계 기준과 해석</summary>
      <p>같은 링크 또는 24시간 안에 같은 제목으로 나온 기사를 묶습니다. 한 묶음 안에서 한 번이라도 나온 신호를 항목별로 한 번씩 셉니다. 항목끼리는 겹칠 수 있습니다.</p>
      <p>검수자 긴급 지정, 주의 표현, 모델의 부정 가능성 순으로 먼저 볼 기사를 고릅니다. 대표 제목에서 단서가 가장 많이 나온 주제로 분류하고 단서가 없으면 모델 유사도 0.56 이상인 관심 주제를 씁니다.</p>
      <p>직접 일치는 검색어가 나온 후보이며, 검수 선정은 담당자가 관련성을 확인한 기사입니다. 논조 분석은 {data.assessed}개 묶음에 적용했습니다. 부정 가능성은 기관에 대한 비판인지 원문 확인이 필요한 추정치입니다.</p>
    </details>
    <h3>먼저 확인할 보도</h3>
    <div className="pi-topics" role="group" aria-label="주제별 보도 선택">
      <button type="button" aria-pressed={!active} onClick={() => setTopic('')}>전체 {data.stories.length}</button>
      {data.topics.map(([name,count]) => <button type="button" key={name} aria-pressed={active === name}
        onClick={() => setTopic(active === name ? '' : name)}>{name} {count}</button>)}
    </div>
    <ol>{visible.slice(0,3).map(renderStory)}</ol>
    {visible.length > 3 && <details key={active}>
      <summary>나머지 {visible.length - 3}개 묶음 보기</summary>
      <ol start={4}>{visible.slice(3).map((s,i) => renderStory(s,i + 3))}</ol>
    </details>}
  </section>;
}
