'use client';

import { useState } from 'react';
import { kst } from '@/lib/foreign-monitor';
import {
  radarFeedback, radarLabels, radarMatches, radarMaxBytes, readRadarImport,
  type RadarArticle, type RadarDecision, type RadarFilters,
} from '@/lib/radar-import';

const repo = 'https://github.com/businessradar/businessradar-sdk-typescript/blob/main/src/';
const initial:RadarFilters = {company:'',category:'',material:false,status:''};
const choices = Object.keys(radarLabels) as RadarDecision[];

function Categories({items}:{items:RadarArticle['categories']}) {
  return <div className="br-tags">{items.map((item,i) =>
    <span key={i} className={item.material ? 'br-important' : ''}>{item.path}
      {' · '}{item.material ? '중요' : '일반'} · 우선순위 {item.priority ?? '미표시'}
    </span>)}</div>;
}

function ArticleRow({item,decision,choose}:{
  item:RadarArticle; decision?:RadarDecision; choose:(decision?:RadarDecision)=>void;
}) {
  return <article className="br-entry">
    <div className="br-by">
      <b>{item.source}</b> · {kst(item.at)} KST {item.clustered && ' · 묶음 표시'}
      {decision && <strong>{radarLabels[decision]}</strong>}
    </div>
    <h4>{item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a> : item.title}</h4>
    {item.categories.length>0 && <div className="br-context">
      <b>기사 분류</b><Categories items={item.categories}/>
    </div>}
    {item.companies.map((company,i) => <div key={i} className="br-context">
      <b>{company.name} {company.country && '('+company.country+')'}
        {company.via !== null && <small>{company.via<0 ? '관련 기사 경유' : '관련 기사 '+(company.via+1)+' 경유'}</small>}
      </b>
      {company.categories.length ? <Categories items={company.categories}/> : <span>기업별 분류 없음</span>}
    </div>)}
    {!item.companies.length && <p>연결된 기업 정보가 없습니다.</p>}
    {item.links.length>0 && <details>
      <summary>관련 기사 {item.links.length}건</summary>
      <ol>{item.links.map((url,i) => <li key={i}>{url ?
        <a href={url} target="_blank" rel="noopener noreferrer">{new URL(url).hostname} 원문</a> : '링크 미제공'}</li>)}</ol>
    </details>}
    {item.id ? <div className="br-actions" role="group" aria-label={item.title+' 기사 판정'}>
      {choices.map(choice => <button type="button" key={choice} aria-pressed={decision===choice}
        onClick={() => choose(choice)}>{radarLabels[choice]}</button>)}
      {decision && <button type="button" onClick={() => choose()}>판정 취소</button>}
    </div> : <p>사용 가능한 기사 ID가 없어 읽기만 가능합니다.</p>}
  </article>;
}

export function RadarImport() {
  const [batch,setBatch] = useState<ReturnType<typeof readRadarImport>>();
  const [decisions,setDecisions] = useState(new Map<string,RadarDecision>());
  const [filters,setFilters] = useState(initial);
  const [limit,setLimit] = useState(6);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const articles = batch?.articles ?? [];
  const shown = articles.filter(a => radarMatches(a,filters,decisions.get(a.id)));
  const companies = new Set(articles.flatMap(a => a.companies.map(c => c.name)));
  const feedback = radarFeedback(articles,decisions);

  function filter(change:Partial<RadarFilters>) {
    setFilters({...filters,...change});
    setLimit(6);
  }
  function replace(next?:typeof batch) {
    if (decisions.size && !window.confirm('현재 기사와 판정을 지울까요? 필요한 판정은 먼저 파일로 저장하세요.')) return;
    setBatch(next);
    setDecisions(new Map());
    filter(initial);
    setError('');
  }
  async function read(file:File) {
    setBusy(true);
    setError('');
    try {
      if (file.size>radarMaxBytes) throw Error('5MB 이하의 JSON 파일을 선택하세요.');
      const content = await file.text().catch(() => {throw Error('파일을 열 수 없습니다.');});
      replace(readRadarImport(content));
    } catch (e) { setError(e instanceof Error ? e.message : '파일을 확인하세요.'); }
    finally { setBusy(false); }
  }
  function save() {
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([JSON.stringify(feedback,null,2)],{type:'application/json'}));
    a.href = url;
    a.download = 'article-feedback-review.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url),30000);
  }
  return <details className="br-import">
    <summary>Business Radar JSON 검토 <span>선택 기능 · 이 탭에서만 처리</span></summary>
    <p>이용 권한이 있는 기사 목록만 여세요. 기사 배열, results가 있는 페이지 또는 페이지 배열을 지원합니다. 한 파일에 최대 5MB, 500건까지 읽습니다.</p>
    <p>API 연결이나 자동 제출 없이 브라우저에서 검토합니다. 탭을 닫거나 새로고침하면 목록과 판정이 사라집니다. 원문 링크는 외부 사이트에서 열립니다.</p>
    <fieldset disabled={busy}>
      <div className="br-file">
        <label>기사 목록 JSON<input type="file" accept=".json,application/json" onChange={e => {
          const file=e.currentTarget.files?.[0];
          e.currentTarget.value='';
          if (file) void read(file);
        }}/></label>
        {batch && <button type="button" onClick={() => replace()}>목록과 판정 지우기</button>}
      </div>
      {busy && <p role="status">목록을 읽고 있습니다.</p>}
      {error && <p role="alert">{error}</p>}
      {batch && <>
        <div className="br-numbers">
          <b>기사 {articles.length}건</b><span>기업명 {companies.size}개</span>
          <span>묶음 표시 {articles.filter(a => a.clustered).length}건</span>
          <span>관련 기사 연결 {articles.reduce((n,a) => n+a.links.length,0)}건</span>
        </div>
        {batch.partial && <p className="br-notice">추가 페이지가 있거나 전체 건수보다 적습니다. 파일에 들어 있는 기사만 표시합니다.</p>}
        {!!batch.duplicates && <p>동일한 ID와 검토 정보가 중복된 {batch.duplicates}건을 합쳤습니다.</p>}
        <div className="br-filters">
          <label>기업명<input type="search" value={filters.company} maxLength={120}
            onChange={e => filter({company:e.target.value})}/></label>
          <label>위험 분류<input type="search" value={filters.category} maxLength={120}
            onChange={e => filter({category:e.target.value})}/></label>
          <label>기사 판정<select value={filters.status} onChange={e => filter({status:e.target.value as RadarFilters['status']})}>
            <option value="">전체</option><option value="pending">미판정</option>
            {choices.map(c => <option key={c} value={c}>{radarLabels[c]}</option>)}
          </select></label>
          <label className="fm-check"><input type="checkbox" checked={filters.material}
            onChange={e => filter({material:e.target.checked})}/>중요 분류만</label>
        </div>
        <p>중요 여부와 우선순위는 파일의 표시값입니다. 조건에 맞는 기사를 찾고 판정은 기사 단위로 기록합니다.</p>
        <div className="br-actions">
          <strong aria-live="polite">검색 결과 {shown.length}건</strong>
          <button type="button" onClick={() => filter(initial)}>필터 초기화</button>
          <button type="button" className="fm-primary" onClick={save} disabled={!feedback.length}>
            전체 판정 {feedback.length}건 JSON 저장</button>
        </div>
        <p>저장 파일에는 필터와 관계없이 판정한 기사의 ID와 판정 유형만 들어갑니다.</p>
        {shown.slice(0,limit).map(item => <ArticleRow key={articles.indexOf(item)} item={item}
          decision={decisions.get(item.id)} choose={choice => setDecisions(previous => {
            const next = new Map(previous);
            if (choice) next.set(item.id,choice);
            else next.delete(item.id);
            return next;
          })}/>)}
        {shown.length>limit && <button type="button" onClick={() => setLimit(limit+6)}>
          {Math.min(shown.length-limit,6)}건 더 보기</button>}
      </>}
    </fieldset>
    <p className="br-links">공개 SDK 형식 참고 · <a href={repo+'resources/news/articles/articles.ts'}
      target="_blank" rel="noopener noreferrer">기사와 판정</a> · <a href={repo+'core/pagination.ts'}
      target="_blank" rel="noopener noreferrer">페이지 구조</a></p>
  </details>;
}
