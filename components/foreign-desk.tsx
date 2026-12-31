'use client';

import { WorkTitle } from './work-ui';
import { useArticleFilters } from './article-filters';
import { useEffect, useMemo, useRef, useState } from 'react';
import { sampleBatch } from '@/lib/foreign-demo';
import { publisherFor } from '@/lib/domestic-publishers';
import { countryFilterName } from '@/lib/article-filters';
import {
  approved, csvReport, isKorea, knownCountry, koreaTerms, kst, languageNames, normalize, readBatch, readSettings,
  selectEntries, seoulTerms, storyGroups, terms, today, workCopy,
  type Batch, type Entry, type Filters,
} from '@/lib/foreign-monitor';
import {
  domesticAlerts, domesticKeywords, domesticSample, editions, editionWindow,
  latestIssue, selectDomestic, type Edition,
} from '@/lib/domestic-desk';
import { queryArticles, type Query } from '@/lib/foreign-query';
import { ForeignEditor } from './foreign-editor';
import { ForeignReport } from './foreign-report';

const cleanFilters: Filters = { keywords: '', from: '', to: '', foreignOnly: true, publisher: '', lang: '' };
const countryFacet = {
  id:'country', label:'매체 소재국',
  value:({review}:Entry) => countryFilterName(review.publisher),
};
const regionFacet = {
  id:'region', label:'매체 권역',
  value:({article}:Entry) => publisherFor(article.source)?.region || '미분류',
};
const sharedFacets = [
  {id:'source', label:'매체', value:({article}:Entry) => article.source || '매체 미확인'},
  {id:'language', label:'기사 언어', value:({review}:Entry) => review.lang, display:(lang:string) => languageNames[lang] || lang},
];
const domesticFacets = [regionFacet, ...sharedFacets];
const overseasFacets = [countryFacet, ...sharedFacets];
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
const initialQuery = (domestic: boolean): Query => ({
  keywords: domestic ? domesticKeywords : seoulTerms, from: kst(Date.now() - 86400000).slice(0,10), to: today(),
});

type Props = {
  mode: Mode; domestic?: boolean; initialBatch?: Batch; initialTitle?: string;
  initialEdition?: Edition; initialIssueDate?: string;
};

export function ForeignDesk({mode,domestic=false,initialBatch,initialTitle,initialEdition,initialIssueDate}: Props) {
  const connected = mode === 'connected';
  const demoBatch = domestic ? domesticSample : sampleBatch;
  const defaultAlerts = domestic ? domesticAlerts : urgentTerms;
  const defaultTitle = domestic ? '국내 언론보도 동향' : '외신 동향';
  const defaults = domestic ? {...cleanFilters,foreignOnly:false} : cleanFilters;
  const [batch, setBatch] = useState<Batch>(() => initialBatch ?? (connected ? readBatch([]) : demoBatch()));
  const [edition, setEdition] = useState<Edition>(domestic ? initialEdition || '전체' : '전체');
  const [issueDate, setIssueDate] = useState(() => initialIssueDate || latestIssue(batch.entries));
  const [includeUnknown, setIncludeUnknown] = useState(false);
  const windowKst = editionWindow(edition, issueDate);
  const [view, setView] = useState<'api' | 'file' | 'example'>(initialBatch ? 'file' : connected ? 'api' : 'example');
  const [query, setQuery] = useState(() => initialQuery(domestic));
  const [search, setSearch] = useState<{params: Query; next: number | null} | null>(null);
  const [filters, setFilters] = useState(initialBatch ? {...cleanFilters,foreignOnly:false} : defaults);
  const [alerts, setAlerts] = useState(defaultAlerts);
  const [title, setTitle] = useState(initialTitle || defaultTitle);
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
  function clearDomesticFilters(next: Batch) {
    setEdition('전체'); setIssueDate(latestIssue(next.entries)); setIncludeUnknown(false);
  }
  function replace(next: Batch, origin: typeof view) {
    setBatch(next); setView(origin); setDirty(false); setSearch(null);
    setNote(''); setFilters(defaults); setStage('전체');
    facets.clear(); setIncludeUnknown(false);
    if (origin !== 'api') {
      setTitle(defaultTitle); setAlerts(defaultAlerts);
      if (domestic) clearDomesticFilters(next);
    }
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
      if (pages.some(p=>p?.demo === true) && pages.some(p=>p?.demo !== true))
        throw new Error('가상 예시와 실제 자료는 따로 열어 주세요.');
      replace(readBatch(pages), 'file');
      const settings = readSettings(pages[0]);
      if (settings) {
        setAlerts(settings.alerts);
        setTitle(settings.title);
        setFilters({...defaults, keywords:settings.keywords});
        const saved = pages[0].settings;
        if (domestic && editions.includes(saved.edition) && editionWindow(saved.edition,saved.issueDate)) {
          setEdition(saved.edition); setIssueDate(saved.issueDate);
        }
      }
      if (pages.some(p => p?.format)) setNote('사본을 열었습니다. 권한과 검수 상태는 다시 확인하세요.');
    } catch (error) {
      setNote(error instanceof SyntaxError ? 'JSON 파일 형식을 확인하세요.' : String(error));
    } finally { setBusy(false); }
  }
  async function fetchPage(append: boolean) {
    if (busy || !connected || (!append && !confirmReplace())) return;
    if (!append && edition !== '전체' && !windowKst) {setNote('발행 기준일을 확인하세요.'); return;}
    const dates = windowKst ? {from:windowKst.from,to:windowKst.to} : {};
    const params = append && search ? search.params : {...query, ...dates, cutoff: new Date().toISOString()};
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
  const outlets = new Map<string, number>();
  const unknownPublishers = entries.filter(e=>!knownCountry(e.review.publisher)).length;
  const available = useMemo(() => entries.filter(({review}) => domestic
    ? isKorea(review.publisher) || (includeUnknown && !knownCountry(review.publisher))
    : !filters.foreignOnly || !isKorea(review.publisher)), [entries, domestic, includeUnknown, filters.foreignOnly]);
  const base = useMemo(() => domestic
    ? selectDomestic(entries, filters, edition, issueDate, '', includeUnknown)
    : selectEntries(entries, filters), [entries, filters, domestic, edition, issueDate, includeUnknown]);
  // Base the presence of the region selector on the loaded sources, even if filters hide them.
  const fields = !domestic ? overseasFacets : entries.some(e => publisherFor(e.article.source)) ? domesticFacets : sharedFacets;
  const facets = useArticleFilters(base, fields, available);
  const selected = facets.rows;
  for (const e of selected) {
    const name = e.article.source || '매체 미확인';
    outlets.set(name,(outlets.get(name)||0)+1);
  }
  const outsideQuery = !!(windowKst && search && (search.params.from > windowKst.from || search.params.to < windowKst.to));
  const partial = batch.partial || outsideQuery;
  const issueLabel = windowKst ? issueDate + '-' + edition : today();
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
    <WorkTitle section={domestic?'국내 기사':'해외 기사'}>{domestic ? '국내 언론 검수실' : '외신 검수실'} <small>{datasets[view]}</small></WorkTitle>
    <div className="fm-head work-actions">
      <div className="fm-tools">
        {mode !== 'offline' && (mode!=='guest'||domestic) && <a href={domestic ? "/monitor/match/" : "/monitor/match/?scope=world"}>기관별 기사 선별</a>}
        {view !== 'example' && <button disabled={busy} onClick={() => { if (confirmReplace()) replace(demoBatch(),'example'); }}>예시</button>}
        <input ref={picker} hidden type="file" accept=".json,application/json" multiple aria-label="뉴스 JSON 파일"
          onChange={e => { const files = Array.from(e.target.files || []); e.target.value = ''; void loadFiles(files); }}/>
        <button disabled={busy} onClick={() => picker.current?.click()}>JSON 열기</button>
        <button disabled={!entries.length || busy} onClick={() => {
          const settings = { title, alerts, keywords: filters.keywords, ...(domestic ? { edition, issueDate } : {}) };
          download(workCopy(batch, settings), prefix + 'review-' + issueLabel + '.json', 'application/json'); setDirty(false);
        }}>{dirty ? '● ' : ''}사본 저장</button>
      </div>
    </div>

    <fieldset className="fm-search" disabled={busy}>
      <div className="fm-line">
        <b>{connected ? '고객 뉴스에서 검색' : '현재 자료에서 검색'}</b>
        {domestic ? <>
          <button onClick={() => preset(domesticKeywords)}>군포시·시의회</button>
          <button onClick={() => preset('교통, 버스, 지하철, 환승, 주거, 정비, 재건축, 주택')}>교통·주거</button>
          <button onClick={() => preset('안전, 재난, 대피, 사고, 화재, 침수, 폭설')}>안전·재난</button>
        </> : <>
          <button onClick={() => preset(seoulTerms)}>서울</button>
          <button onClick={() => preset(koreaTerms)}>한국</button>
        </>}
        <span className="fm-dim">쉼표로 나눈 표현 중 하나 이상 · 발행일 KST</span>
      </div>
      {domestic && <div className="fm-filters">
        <div role="group" aria-label="보고서 구분" className="fm-switch">
          {editions.map(key=><button key={key} aria-pressed={key===edition}
            onClick={()=>{setEdition(key); resetSelection();}}>{key==='전체'?'기간 검색':key}</button>)}
        </div>
        {edition!=='전체' && <label>보고서 기준일<input type="date" value={issueDate}
          onChange={e=>{setIssueDate(e.target.value);resetSelection();}}/></label>}
        <p className="fm-dim">{windowKst ? kst(windowKst.start)+' 이상 ~ '+kst(windowKst.end)+' 미만 (KST)'
          : '발행 시각 기준 · 조간은 전일 18시부터 당일 8시 전까지, 석간은 8시부터 18시 전까지'}</p>
      </div>}
      <form onSubmit={e => {e.preventDefault(); if (connected) void fetchPage(false);}}>
        <label>검색어<input placeholder={domestic ? '기관명, 인물, 지역 현안' : '매체가 사용하는 현지어를 입력하세요'} value={connected ? query.keywords : filters.keywords}
          onChange={e => connected ? setQuery({...query,keywords:e.target.value}) : filter({keywords:e.target.value})}/></label>
        {(['from','to'] as const).map(k => <label key={k}>{k === 'from' ? '시작일' : '종료일'}
          <input type="date" disabled={edition!=='전체'} value={edition!=='전체' ? windowKst?.[k] || '' : (connected ? query : filters)[k]} onChange={e => connected ?
            setQuery({...query,[k]:e.target.value}) : filter({[k]:e.target.value})}/></label>)}
        {connected ? <button className="fm-primary" type="submit">{busy ? '조회 중' : '뉴스 조회'}</button>
          : <button type="button" onClick={() => {facets.clear(); filter(defaults); setStage('전체'); if (domestic) clearDomesticFilters(batch);}}>초기화</button>}
      </form>
      {search && <div className="fm-line fm-dim">
        <span>조회 결과 · {search.params.from} ~ {search.params.to} · {search.params.keywords}</span>
        {search.next !== null && <button onClick={() => void fetchPage(true)}>다음 결과 불러오기</button>}
      </div>}
      <div className="fm-filters">
        {connected && <label>결과 내 검색<input value={filters.keywords} onChange={e => filter({keywords:e.target.value})}/></label>}
        {domestic ? (unknownPublishers>0 || includeUnknown) && <label className="fm-check">
          <input type="checkbox" checked={includeUnknown} onChange={e=>{setIncludeUnknown(e.target.checked);resetSelection();}}/>
          소재국 미확인 {unknownPublishers}건도 표시</label>
          : <label className="fm-check"><input type="checkbox" checked={filters.foreignOnly} onChange={e => filter({foreignOnly:e.target.checked})}/>한국 소재 매체 제외</label>}
        <details><summary>주의 표현 설정</summary>
          <label>기사 제목·발췌문에서 확인할 표현<textarea rows={3} value={alerts} onChange={e => {setAlerts(e.target.value); setDirty(true); resetSelection();}}/></label>
          <p className="fm-dim">표현이 일치하면 검토 대상으로 표시합니다. 실제 논조와 긴급 여부는 검수자가 판단합니다.</p>
        </details>
      </div>
      {facets.controls({onChange:resetSelection})}
    </fieldset>

    {note && <p className="fm-warn" role="status">{note}</p>}
    {edition !== '전체' && !windowKst && <p className="fm-warn">보고서 기준일을 입력하세요.</p>}
    {outsideQuery && <p className="fm-warn">선택한 발행 범위가 기존 조회 기간을 벗어납니다. 뉴스를 다시 조회하세요.</p>}
    {edition === '전체' && filters.from && filters.to && filters.from > filters.to && <p className="fm-warn">시작일이 종료일보다 늦습니다.</p>}
    {(batch.partial || badDates > 0) && <p className="fm-warn">
      {batch.partial && '일부 자료만 불러왔습니다. '} {batch.skipped > 0 && '제목·주소 오류 ' + batch.skipped + '건 제외. '}
      {badDates > 0 && '발행 시각 미상 ' + badDates + '건은 기간 검색과 검수 완료에서 제외됩니다.'}
    </p>}

    <div className="fm-metrics" aria-live="polite">
      <div>선택 기사<strong>{selected.length}<small> / {entries.length}건</small></strong></div>
      <div>기사군<strong>{groups.length}<small>개</small></strong></div>
      {domestic ? <div>보도 매체<strong>{outlets.size - Number(outlets.has('매체 미확인'))}<small>개</small></strong></div>
        : <div>언어 미확인<strong>{unknown}<small>건</small></strong></div>}
      <div>주의 대상<strong>{risks}<small>건</small></strong></div>
      <div>검수 완료<strong>{ready}<small>건</small></strong></div>
    </div>

    {domestic && !!entries.length && <details className="fm-coverage">
      <summary>매체별 보도 건수 · 현재 선택 기준</summary>
      <div className="fm-line">{[...outlets].sort((a,b)=>b[1]-a[1]).map(([name,count])=>
        <span key={name}>{name} {count}건</span>)}</div>
      <p className="fm-dim">매체명 기준 집계입니다. 같은 제목의 전재 후보도 보도 건수에 각각 포함됩니다.</p>
    </details>}
    {!domestic && !!entries.length && <details className="fm-coverage">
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
        <button disabled={!ready} onClick={() => download(csvReport(selected,batch.demo,partial),
          prefix + 'checked-' + issueLabel + '.csv','text/csv;charset=utf-8')}>승인 {ready}건 CSV</button>
        <button className="fm-primary" disabled={!ready} onClick={() => setReport(!isReport)}>
          {isReport ? '검수로 돌아가기' : '보고서 보기'}</button>
      </div>
    </div>
    {isReport ? <>
      <label className="fm-caption">보고서 제목<input value={title} onChange={e => {setTitle(e.target.value); setDirty(true);}}/></label>
      <ForeignReport entries={selected} label={title} demo={batch.demo} partial={partial}
        domestic={domestic} edition={edition} issueDate={windowKst ? issueDate : ''}/>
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
