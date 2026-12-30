'use client';

import { useEffect, useState } from 'react';
import {
  approve, approved, kst, languageNames, missingFields, revise,
  type Entry, type Review,
} from '@/lib/foreign-monitor';
import { deviceTranslator, translateExcerpt } from '@/lib/foreign-translate';

type Props = {
  entry: Entry;
  demo: boolean;
  update: (next: Entry) => void;
};

export function ForeignEditor({ entry, demo, update }: Props) {
  const { article: a, hint, review: r } = entry;
  const [local, setLocal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [translation, setTranslation] = useState('');
  const [error, setError] = useState('');
  const [canTranslate, setCanTranslate] = useState(false);
  useEffect(() => { setLocal(!!deviceTranslator()); }, []);
  function change(patch: Partial<Omit<Review, 'approvedAt'>>) {
    if (patch.lang || patch.publisher !== undefined) {
      setCanTranslate(false);
      setTranslation('');
      setError('');
    }
    update(revise(entry, patch));
  }
  async function translate() {
    setBusy(true);
    setError('');
    try {
      setTranslation(await translateExcerpt(r.lang, a.title, a.snippet));
    } catch {
      setError('기기 번역을 사용할 수 없습니다. 언어팩이나 브라우저 지원 여부를 확인하세요.');
    } finally {
      setBusy(false);
    }
  }
  const missing = missingFields(entry);
  const display = (code: string) => languageNames[code] || code;
  return <section className="fm-editor" aria-label="기사 검수">
    <div className="fm-line">
      <b>{a.source || '출처 미확인'}</b>
      <span>{a.publicationDatetime ? kst(Date.parse(a.publicationDatetime)) + ' KST' : '발행 시각 미상'}</span>
      {!demo && <a href={a.url} target="_blank" rel="noopener noreferrer">원문 확인 ↗</a>}
    </div>
    <h2 dir="auto">{a.title}</h2>
    {a.snippet && <p dir="auto" className="fm-snippet">{a.snippet}</p>}
    <div className="fm-fields">
      <label>매체 소재국<input value={r.publisher} placeholder="국가명 또는 코드" disabled={busy}
        onChange={e => change({ publisher: e.target.value })} /></label>
      <label>기사 대상국<output>{a.country || '미확인'}</output></label>
      <label>기사 언어<select value={r.lang} disabled={busy} onChange={e => change({ lang: e.target.value })}>
        {!Object.hasOwn(languageNames, r.lang) && <option value={r.lang}>{r.lang}</option>}
        {Object.entries(languageNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
    </div>
    <p className={hint.conflict ? 'fm-warn' : 'fm-dim'}>
      등록 언어 {display(hint.declared)} · 기사 추정 {display(hint.detected)}
      {hint.conflict && ' · 서로 달라 원문 대조가 필요합니다.'}
      {a.sourceCountry && a.sourceCountry !== r.publisher && ' · 최초 매체 국가 ' + a.sourceCountry}
    </p>
    {local && !['und','ko'].includes(r.lang) && <details className="fm-translator">
      <summary>기기에서 제목과 발췌문 번역</summary>
      <p className="fm-dim">언어팩이 내려받아질 수 있습니다. 자동 번역 결과는 원문과 대조하세요.</p>
      <label className="fm-check"><input type="checkbox" checked={canTranslate} disabled={busy} onChange={e => setCanTranslate(e.target.checked)}/>기기 번역 허용 범위 확인</label>
      <button type="button" onClick={translate} disabled={!canTranslate || busy}>{busy ? '번역 중' : '한국어로 번역'}</button>
      {error && <p role="alert">{error}</p>}
      {translation && <p>{translation}</p>}
    </details>}
    <div className="fm-line fm-review-heading">
      <b>검수 기록</b>
      <label className="fm-check"><input type="checkbox" checked={r.urgent} onChange={e => change({ urgent: e.target.checked })}/>긴급 검토</label>
    </div>
    <label>한국어 요약<textarea rows={3} placeholder="핵심 보도 내용과 대응이 필요한 쟁점을 작성하세요." value={r.summary} onChange={e => change({summary: e.target.value})}/></label>
    <div className="fm-fields fm-pair">
      <label>검수자<input value={r.reviewer} placeholder="이름" onChange={e => change({reviewer: e.target.value})}/></label>
      <label>제공 근거<input value={r.basis} placeholder="허용 범위 또는 계약 참조" onChange={e => change({basis: e.target.value})}/></label>
    </div>
    <label className="fm-check"><input type="checkbox" checked={r.rights} onChange={e => change({rights:e.target.checked})}/>원문 대조 및 요약·링크 제공 권한 확인</label>
    <div className="fm-line fm-finish">
      <span>{approved(entry) ? '검수 완료 · ' + kst(Date.parse(r.approvedAt)) + ' KST' :
        missing.length ? '필요 항목 · ' + missing.join(', ') : '모든 항목이 작성됐습니다.'}</span>
      {approved(entry) ? <button onClick={() => change({})}>검수 취소</button> :
        <button className="fm-primary" disabled={!!missing.length} onClick={() => update(approve(entry))}>검수 완료</button>}
    </div>
  </section>;
}
