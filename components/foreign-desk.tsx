'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { sampleBatch } from '@/lib/foreign-demo';
import {
  approved, csvReport, koreaTerms, kst, languageNames, normalize, readBatch, readSettings,
  selectEntries, seoulTerms, storyGroups, terms, today, workCopy,
  type Batch, type Entry, type Filters,
} from '@/lib/foreign-monitor';
import { queryArticles, type Query } from '@/lib/foreign-query';
import { ForeignEditor } from './foreign-editor';
import { ForeignReport } from './foreign-report';

const cleanFilters: Filters = { keywords: '', from: '', to: '', foreignOnly: true, publisher: '', lang: '' };
const urgentTerms = '비판, 논란, criticism, backlash, investigation, safety concerns, 批判, 批评, 批評, polémique, controversia';
const pageSize = 20;
type Stage = '전체' | '주의' | '대기' | '완료';
type Mode = 'connected' | 'guest' | 'offline';

function download(data: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], {type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
const initialQuery = (): Query => ({
  keywords: seoulTerms, from: kst(Date.now() - 86400000).slice(0,10), to: today(),
});

export function ForeignDesk({mode,initialBatch,initialTitle}: { mode: Mode; initialBatch?:Batch; initialTitle?:string }) {
  const connected = mode === 'connected';
  const [batch, setBatch] = useState<Batch>(() => initialBatch ?? (connected ? readBatch([]) : sampleBatch()));
  const [view, setView] = useState<'api' | 'file' | 'example'>(initialBatch ? 'file' : connected ? 'api' : 'example');
  const [query, setQuery] = useState(initialQuery);
  const [search, setSearch] = useState<{params: Query; next: number | null} | null>(null);
  const [filters, setFilters] = useState(initialBatch ? {...cleanFilters,foreignOnly:false} : cleanFilters);
  const [alerts, setAlerts] = useState(urgentTerms);
  const [title, setTitle] = useState(initialTitle || '외신 동향');
  const [stage, setStage] = useState<Stage>('전체');
  const [active, setActive] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [report, setReport] = useState(false);
  const [note, setNote] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!dirty) return;
    const preventLoss = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    const guardLink = (e: MouseEvent) => {
      const a = e.target instanceof Element && e.target.closest('a');
      if (!a || a.target || a.hasAttribute('download') || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (!window.confirm('저장하지 않은 검수 기록이 있습니다. 페이지에서 나갈까요?')) e.preventDefault();
    };
    window.addEventListener('beforeunload', preventLoss);
    document.addEventListener('click', guardLink, true);
    return () => {
      window.removeEventListener('beforeunload', preventLoss);
      document.removeEventListener('click', guardLink, true);
    };
  }, [dirty]);

  function resetSelection() {
    setActive(''); setLimit(pageSize); setReport(false);
  }
  function filter(part: Partial<Filters>) {
    setFilters(current => ({...current, ...part}));
    resetSelection();
  }
  function replace(next: Batch, origin: typeof view) {
    setBatch(next); setView(origin); setDirty(false); setSearch(null);
    setNote(''); setFilters(cleanFilters); setStage('전체');
    if (origin !== 'api') {setTitle('외신 동향'); setAlerts(urgentTerms);}
    resetSelection();
  }
  function confirmReplace() {
    return !dirty || window.confirm('저장하지 않은 검수 기록을 버리고 새 자료로 교체할까요?');
  }
  async function loadFiles(files: File[]) {
    if (!files.length || !confirmReplace()) return;
    setBusy(true);
    try {
      const pages = await Promise.all(files.map(async f => JSON.parse((await f.text()).replace(/^\uFEFF/, ''))));
      replace(readBatch(pages), 'file');
      const settings = readSettings(pages[0]);
      if (settings) {
        setAlerts(settings.alerts);
        setTitle(settings.title);
        setFilters({...cleanFilters, keywords:settings.keywords});
      }
      if (pages.some(p => p?.format)) setNote('사본을 열었습니다. 권한과 검수 상태는 다시 확인하세요.');
    } catch (error) {
      setNote(error instanceof SyntaxError ? 'JSON 파일 형식을 확인하세요.' : String(error));
    } finally { setBusy(false); }
  }
  async function fetchPage(append: boolean) {
    if (busy || !connected || (!append && !confirmReplace())) return;
    const params = append && search ? search.params : {...query, cutoff: new Date().toISOString()};
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 30000);
    setBusy(true); setNote('');
    try {
      const page = await queryArticles(params, append ? search?.next ?? 0 : 0, controller.signal);
      if (append) {
        setBatch(prev => {
          const urls = new Set(prev.entries.map(e => e.article.url));
          const skipped = prev.skipped + page.batch.skipped;
          return {
            ...page.batch, skipped, partial: page.next !== null || skipped > 0,
            entries: prev.entries.concat(page.batch.entries.filter(e => !urls.has(e.article.url))),
          };
        });
        setLimit(n => n + pageSize);
      } else replace(page.batch, 'api');
      setSearch({params, next: page.next});
    } catch (err) {
      setNote(controller.signal.aborted ? '조회 시간이 초과됐습니다. 기간을 줄여 주세요.' :
        err instanceof Error ? err.message : '연결을 확인하세요.');
    } finally {
      window.clearTimeout(timer); request.current = null; setBusy(false);
    }
  }
  function update(next: Entry) {
    setDirty(true);
    setActive(next.article.url);
    setBatch(current => ({...current, entries: current.entries.map(
      old => old.article.url === next.article.url ? next : old
    )}));
  }

  const entries = batch.entries;
  const publishers = [...new Set(entries.map(e => e.review.publisher.trim() || '미확인'))].sort();
  const languages = [...new Set(entries.map(e => e.review.lang))].sort();
  const selected = useMemo(() => selectEntries(entries, filters), [entries, filters]);
  const access = useMemo(() => new Map(selected.map(e => [e.article.url, e])), [selected]);
  const flags = useMemo(() => {
    const phrases = terms(alerts).map(normalize);
    return new Map(selected.map(({article: a, review}) => {
      const content = normalize(a.title + '\n' + a.snippet);
      return [a.url, review.urgent ? '긴급' : phrases.find(s => content.includes(s))];
    }));
  }, [alerts, selected]);
  const groups = useMemo(() => storyGroups(selected), [selected]);
  const ready = selected.filter(approved).length;
  const languageCounts = new Map<string, number>();
  for (const { review } of selected) languageCounts.set(review.lang, (languageCounts.get(review.lang) || 0) + 1);
  const risks = selected.filter(e => flags.get(e.article.url)).length;
  const visible = groups.map(g => ({
    ...g, shown: g.members.filter(m => {
      const entry = access.get(m.url)!;
      return stage === '전체' || (stage === '주의' ? !!flags.get(m.url) : approved(entry) === (stage === '완료'));
    }),
  })).filter(g => g.shown.length);
  const focused = entries.find(e => e.article.url === active) ?? access.get(visible[0]?.shown[0].url);
  const firstInGroup = visible.find(g => g.shown.some(m => m.url === focused?.article.url));
  const prefix = batch.demo ? 'example-' : 'wpm-';
  const isReport = report && ready > 0;
  const unknown = selected.filter(e => e.review.lang === 'und').length;
  const badDates = entries.filter(e => !e.article.publicationDatetime).length;
  const datasets = { example: '가상 예시', api: '고객 API', file: batch.demo ? '예시 사본' : '불러온 자료' };

  function preset(text: string) {
    if (connected) setQuery({...query, keywords:text});
    else filter({keywords:text});
  }
  return <div lang="ko" className="fm">
    <div className="fm-head">
      <div>
        <div className="fm-eyebrow">World Press Radar　/　Foreign press</div>
        <h1>외신 검수실 <small>{datasets[view]}</small></h1>
      </div>
      <div className="fm-tools">
        {mode !== 'offline' && <a href="/monitor/match/">기관별 기사 선별</a>}
        {mode === 'guest' && <a href="/access/">고객 로그인</a>}
        {view !== 'example' && <button disabled={busy} onClick={() => { if (confirmReplace()) replace(sampleBatch(),'example'); }}>예시</button>}
        <input ref={picker} hidden type="file" accept=".json,application/json" multiple aria-label="뉴스 JSON 파일"
          onChange={e => { const files = Array.from(e.target.files || []); e.target.value = ''; void loadFiles(files); }}/>
        <button disabled={busy} onClick={() => picker.current?.click()}>JSON 열기</button>
        <button disabled={!entries.length || busy} onClick={() => {
          download(workCopy(batch, { title, alerts, keywords: filters.keywords }), prefix + 'review-' + today() + '.json', 'application/json'); setDirty(false);
        }}>{dirty ? '● ' : ''}사본 저장</button>
      </div>
    </div>

    <fieldset className="fm-search" disabled={busy}>
      <div className="fm-line">
        <b>{connected ? '고객 뉴스에서 검색' : '현재 자료에서 검색'}</b>
        <button onClick={() => preset(seoulTerms)}>서울</button>
        <button onClick={() => preset(koreaTerms)}>한국</button>
        <span className="fm-dim">쉼표로 나눈 표현 중 하나 이상 · 발행일 KST</span>
      </div>
      <form onSubmit={e => {e.preventDefault(); if (connected) void fetchPage(false);}}>
        <label>검색어<input placeholder="매체가 사용하는 현지어를 입력하세요" value={connected ? query.keywords : filters.keywords}
          onChange={e => connected ? setQuery({...query,keywords:e.target.value}) : filter({keywords:e.target.value})}/></label>
        {(['from','to'] as const).map(k => <label key={k}>{k === 'from' ? '시작일' : '종료일'}
          <input type="date" value={(connected ? query : filters)[k]} onChange={e => connected ?
            setQuery({...query,[k]:e.target.value}) : filter({[k]:e.target.value})}/></label>)}
        {connected ? <button className="fm-primary" type="submit">{busy ? '조회 중' : '뉴스 조회'}</button>
          : <button type="button" onClick={() => filter(cleanFilters)}>초기화</button>}
      </form>
      {search && <div className="fm-line fm-dim">
        <span>조회 결과 · {search.params.from} ~ {search.params.to} · {search.params.keywords}</span>
        {search.next !== null && <button onClick={() => void fetchPage(true)}>다음 결과 불러오기</button>}
      </div>}
      <div className="fm-filters">
        {connected && <label>결과 내 검색<input value={filters.keywords} onChange={e => filter({keywords:e.target.value})}/></label>}
        <label>매체 소재국<select value={filters.publisher} onChange={e => filter({publisher:e.target.value})}>
          <option value="">전체</option>{publishers.map(p => <option key={p}>{p}</option>)}</select></label>
        <label>기사 언어<select value={filters.lang} onChange={e => filter({lang:e.target.value})}>
          <option value="">전체</option>{languages.map(l => <option key={l} value={l}>{languageNames[l] || l}</option>)}</select></label>
        <label className="fm-check"><input type="checkbox" checked={filters.foreignOnly} onChange={e => filter({foreignOnly:e.target.checked})}/>한국 소재 매체 제외</label>
        <details><summary>주의 표현 설정</summary>
          <label>기사 제목·발췌문에서 확인할 표현<textarea rows={3} value={alerts} onChange={e => {setAlerts(e.target.value); setDirty(true); resetSelection();}}/></label>
          <p className="fm-dim">표현이 일치하면 검토 대상으로 표시합니다. 실제 논조와 긴급 여부는 검수자가 판단합니다.</p>
        </details>
      </div>
    </fieldset>

    {note && <p className="fm-warn" role="status">{note}</p>}
    {filters.from && filters.to && filters.from > filters.to && <p className="fm-warn">시작일이 종료일보다 늦습니다.</p>}
    {(batch.partial || badDates > 0) && <p className="fm-warn">
      {batch.partial && '일부 자료만 불러왔습니다. '} {batch.skipped > 0 && '제목·주소 오류 ' + batch.skipped + '건 제외. '}
      {badDates > 0 && '발행 시각 미상 ' + badDates + '건은 기간 검색과 검수 완료에서 제외됩니다.'}
    </p>}

    <div className="fm-metrics" aria-live="polite">
      <div>선택 기사<strong>{selected.length}<small> / {entries.length}건</small></strong></div>
      <div>기사군<strong>{groups.length}<small>개</small></strong></div>
      <div>언어 미확인<strong>{unknown}<small>건</small></strong></div>
      <div>주의 대상<strong>{risks}<small>건</small></strong></div>
      <div>검수 완료<strong>{ready}<small>건</small></strong></div>
    </div>

    {!!entries.length && <details className="fm-coverage">
      <summary>서울시 지정 언어권별 기사 수 · 현재 선택 기준</summary>
      <div className="fm-line">{['en','zh','ja','es','fr','de','th','vi','ms'].map(code => {
        const count = (languageCounts.get(code) || 0) + (code === 'ms' ? languageCounts.get('id') || 0 : 0);
        return <span key={code} className={count ? '' : 'fm-zero'}>{code === 'ms' ? '마인어' : languageNames[code]} {count}건</span>;
      })}</div>
      <p className="fm-dim">영·중·일은 매일, 나머지 언어권은 주 2회 점검 대상입니다. 마인어는 말레이어와 인도네시아어를 합산합니다. 기사 수만으로 점검 이행 여부를 확인할 수 없습니다.</p>
    </details>}
    <div className="fm-line fm-toolbar">
      <div className="fm-switch">
        {(['전체','주의','대기','완료'] as const).map(key => <button key={key} aria-pressed={stage===key && !isReport}
          onClick={() => {setStage(key); resetSelection();}}>{key}</button>)}
      </div>
      <div className="fm-tools">
        <button disabled={!ready} onClick={() => download(csvReport(selected,batch.demo,batch.partial),
          prefix + 'checked-' + today() + '.csv','text/csv;charset=utf-8')}>승인 {ready}건 CSV</button>
        <button className="fm-primary" disabled={!ready} onClick={() => setReport(!isReport)}>
          {isReport ? '검수로 돌아가기' : '보고서 보기'}</button>
      </div>
    </div>
    {isReport ? <>
      <label className="fm-caption">보고서 제목<input value={title} onChange={e => {setTitle(e.target.value); setDirty(true);}}/></label>
      <ForeignReport entries={selected} label={title} demo={batch.demo} partial={batch.partial}/>
    </> : <fieldset className="fm-grid" disabled={busy}>
      <section className="fm-stories" aria-label="기사 목록">
        <div className="fm-line"><b>기사군 {visible.length}개</b><span>최근 보도순</span></div>
        {!visible.length && <p>{!entries.length && !search ? '검색어와 기간을 정해 뉴스를 조회하거나 작업 사본을 여세요.' : '조건에 맞는 기사가 없습니다.'}</p>}
        {visible.slice(0,limit).map(g => <div key={g.lead.url} className="fm-cluster">
          {g.members.length > 1 && <span>{g.reason==='url' ? '주소 일치' : '전재 후보'} · 총 {g.members.length}건</span>}
          {g.shown.map(m => {
            const item = access.get(m.url)!;
            const flag = flags.get(m.url);
            return <button key={m.url} className="fm-story" aria-pressed={m.url===focused?.article.url} onClick={() => setActive(m.url)}>
              <span><b>{m.source || '매체 미상'}</b> · {languageNames[m.language] || m.language} · {m.publicationDatetime ? kst(Date.parse(m.publicationDatetime)).slice(5) : '시간 미상'}</span>
              <strong dir="auto">{m.title}</strong>
              {flag && <em>주의 · {flag}</em>}{approved(item) && <small>검수 완료</small>}
            </button>;
          })}
        </div>)}
        {visible.length > limit && <button onClick={() => setLimit(n=>n+pageSize)}>더 보기</button>}
      </section>
      <div className="fm-detail">
        {focused && !firstInGroup && <aside>수정한 기사가 목록 조건에서 벗어났습니다. <button onClick={() => setActive('')}>선택 해제</button></aside>}
        {firstInGroup && firstInGroup.members.length>1 && <aside>선택 자료에서 가장 이른 보도는 {firstInGroup.lead.source}입니다. 원보도 여부는 직접 확인하세요.</aside>}
        {focused && <ForeignEditor key={focused.article.url} entry={focused} demo={batch.demo} update={update}/>}
      </div>
    </fieldset>}
    <footer>
      <p>{batch.demo && '이 자료는 가상 예시입니다. '}검수 기록은 현재 화면에만 유지됩니다. 이동 전 사본을 저장하세요. 사본에는 원문 발췌와 검수 내용이 포함됩니다.</p>
      <p>CSV와 보고서는 목록 탭에 관계없이 검색 범위의 검수 완료 건만 포함합니다. 긴급 표시와 승인 기록은 외부로 전송되지 않습니다.</p>
    </footer>
  </div>;
}
