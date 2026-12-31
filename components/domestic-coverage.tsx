'use client';

import { WorkTitle } from './work-ui';
import { useEffect, useMemo, useState } from 'react';
import { useCustomerAccess } from './customer-access-provider';
import { brandKey, domesticPublishers, feedLabel, regionalCount, regions } from '@/lib/domestic-publishers';
import { tenders } from '@/lib/domestic-tenders';
import {
  agenciesFor, allTenderNames, checkedTime, collectionLabel, needsCollectionCheck, coverageCsv, coverageRows, requiredNames, rightsNote,
  type Observation,
} from '@/lib/domestic-coverage';
import { today } from '@/lib/foreign-monitor';

type Results={observation:Observation|null;failed:boolean};
type Filter='전체'|'등록'|'미등록'|'수집 점검';

export function DomesticCoverage() {
  const {isReady,hasToken}=useCustomerAccess();
  const [text,setText]=useState('');
  const [agency,setAgency]=useState('');
  const combined=agency==='세 기관 전체';
  const tender=tenders.find(t=>t.agency===agency);
  const [query,setQuery]=useState('');
  const [region,setRegion]=useState('');
  const [requestedFilter,setFilter]=useState<Filter>('전체');
  const [data,setData]=useState<Results>();
  const [error,setError]=useState(false);
  const [limit,setLimit]=useState(30);
  const [refresh,setRefresh]=useState(0);
  const [interactive,setInteractive]=useState(false);
  useEffect(()=>setInteractive(true),[]);
  useEffect(()=>{
    setData(undefined);
    setError(false);
    if(!isReady||!hasToken)return;
    const controller=new AbortController();
    fetch('/api/customer/press/?scope=kr&coverage=1',{signal:controller.signal,cache:'no-store'})
      .then(async response=>{
        if(!response.ok)throw Error();
        const result=await response.json();
        if(!controller.signal.aborted)setData(result);
      }).catch(()=>{if(!controller.signal.aborted)setError(true);});
    return ()=>controller.abort();
  },[isReady,hasToken,refresh]);

  const observation=hasToken?data?.observation:null;
  const names=useMemo(()=>combined?allTenderNames:tender?.names??requiredNames(text),[combined,tender,text]);
  const rows=useMemo(()=>coverageRows(names,observation),[names,observation]);
  const missing=rows.filter(row=>!row.publisher).length;
  const found=rows.length-missing;
  const related=rows.filter(row=>row.followup?.related).length;
  const issues=rows.filter(needsCollectionCheck).length;
  const options:Filter[]=observation?['전체','등록','미등록','수집 점검']:['전체','등록','미등록'];
  const filter=options.includes(requestedFilter)?requestedFilter:'전체';
  const search=brandKey(query);
  const visible=rows.filter(row=>{
    const {requested,publisher:p}=row;
    if(search&&!brandKey(requested).includes(search))return false;
    if(filter==='미등록')return !p;
    if(region&&region!==p?.region)return false;
    if(filter==='수집 점검')return needsCollectionCheck(row);
    return filter!=='등록'||!!p;
  });

  function reset(){
    setQuery('');setRegion('');setFilter('전체');setLimit(30);
  }
  function download(){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([coverageCsv(rows)],{type:'text/csv;charset=utf-8'}));
    a.download='국내-웹매체-'+(agency?agency+'-2027-':names.length?'공고대조-':'등록목록-')+today()+'.csv';
    a.click();
    window.setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  return <div className="fm dc" inert={!interactive} aria-busy={!interactive}>
    <WorkTitle section="업무 도구">국내 매체 대조</WorkTitle>
    <header className="fm-head work-actions">
      <button className="fm-primary" disabled={!interactive} onClick={download}>{names.length?'대조 결과':'등록 목록'} {rows.length}곳 CSV</button>
    </header>
    <div className="dc-layout">
      <section className="dc-paste">
        <h2>공고의 필수 매체</h2>
        <select aria-label="공고 선택" value={agency} onChange={e=>{setAgency(e.target.value);reset();}}>
          <option value="">직접 입력 또는 공고 선택</option>
          <option value="세 기관 전체">2027년 세 기관 전체 · 중복 제외 {allTenderNames.length}곳</option>
          {tenders.map(t=><option key={t.agency} value={t.agency}>2027년 {t.agency} · {t.names.length}곳</option>)}
        </select>
        {combined?<div className="dc-agencies">
          {tenders.map(t=><div key={t.agency}>
            <a href={t.url} target="_blank" rel="noopener noreferrer">{t.agency} 과업지시서 ↗</a>
            <strong>{coverageRows(t.names).filter(r=>r.publisher).length} / {t.names.length} 등록</strong>
          </div>)}
        </div>:tender?<div>
          <a href={tender.url} target="_blank" rel="noopener noreferrer">나라장터 과업지시서 다운로드 ↗</a>
          <p className="fm-dim">과업지시서에 적힌 명칭을 기준으로 대조합니다. 정정 공고와 매체 변경 여부를 확인하세요.</p>
        </div>:<><label>줄바꿈 또는 쉼표로 매체명을 구분하세요.
          <textarea rows={5} maxLength={16000} value={text} placeholder={'경기신문, 중부일보, 군포신문\n부산일보, 부산신문'}
            onChange={e=>{setText(e.target.value);reset();}}/>
        </label>
        <div className="fm-line"><button onClick={()=>{setText('경기신문, 중부일보, 군포신문, 부산일보, 부산신문, KBS');reset();}}>예시 넣기</button>
          <button disabled={!text} onClick={()=>{setText('');reset();}}>입력 지우기</button>
        </div></>}
        <p className="fm-dim">이 브라우저에서만 대조합니다. 중복을 빼고 공백과 영문 대소문자를 무시하되, 비슷한 이름은 합치지 않습니다.</p>
      </section>
      <section className="dc-summary" aria-live="polite">
        <h2>{names.length?(agency?agency+' 지정 매체 ':'입력한 매체 ')+rows.length+'곳':'국내 웹 매체 '+domesticPublishers.length+'곳'}</h2>
        <div className="dc-counts">{names.length?<><div>등록<strong>{found}</strong></div><div>미등록<strong>{missing}</strong></div></>:
        <><div>지역 매체<strong>{regionalCount}</strong></div><div>전국 매체<strong>{domesticPublishers.length-regionalCount}</strong></div></>}
        <div>취재권역<strong>{new Set(rows.flatMap(({publisher:p})=>p&&p.region!=='전국'?[p.region]:[])).size}</strong></div></div>
        <p>매체별 주요 취재권역을 한 곳씩 표시합니다. 등록은 웹 제목 수집 설정을 뜻합니다. 실제 수집 여부와 지면·고객 제공 권한은 별도로 확인하세요.</p>
        {related>0&&<p>미등록 {missing}곳 중 {related}곳은 관련 매체가 있습니다. 미등록 목록에서 명칭과 발행 형태를 확인하세요.</p>}
        {observation&&<p>최근 선별 시작 {checkedTime(observation.at)} KST · 등록 {found}곳 중 수집 점검 필요 {issues}곳</p>}
      </section>
    </div>
    {error||data?.failed?<p className="fm-warn" role="alert">{error?'확인 기록을 불러오지 못해 등록 목록만 표시합니다.':'최근 수집에 실패했습니다. 이전 확인 기록을 표시합니다.'}</p>:
      !observation&&<p className="fm-dim">운영자에게는 내부 시범 프로필의 최근 수집 결과가 함께 표시됩니다.</p>}
    <section className="dc-list">
      <div className="fm-head">
        <div className="fm-tools">{options.map(f=><button key={f} aria-pressed={filter===f}
          onClick={()=>{setFilter(f);setRegion('');setQuery('');setLimit(30);}}>
          {f} {f==='전체'?rows.length:f==='등록'?found:f==='미등록'?missing:issues}</button>)}</div>
        <div className="fm-tools">
          <select aria-label="취재권역" value={region} disabled={filter==='미등록'} onChange={e=>{setRegion(e.target.value);setLimit(30);}}>
            <option value="">모든 권역</option>{regions.map(r=>{
              const n=rows.filter(row=>row.publisher?.region===r).length;
              return n?<option key={r} value={r}>{r} ({n})</option>:null;
            })}
          </select>
          <input type="search" aria-label="목록에서 찾기" placeholder="매체명 찾기" value={query} onChange={e=>{setQuery(e.target.value);setLimit(30);}}/>
          {hasToken&&<button onClick={()=>setRefresh(r=>r+1)}>기록 새로고침</button>}
        </div>
      </div>
      <div className="dc-results"><span>표시 대상 {visible.length}곳</span><span>CSV는 필터와 관계없이 {rows.length}곳을 포함합니다.</span></div>
      <div className="dc-row dc-head"><span>매체명</span><span>취재권역</span><span>웹 등록</span>{observation&&<span>수집 결과 · KST</span>}<span>지면·고객 제공</span></div>
      {visible.slice(0,limit).map(row=>{
        const {publisher:p,requested,check,followup}=row;
        return <div className="dc-row" key={requested}>
          <b>{p?<a href={'https://'+p.articleHost} target="_blank" rel="noopener noreferrer">{p.source} ↗</a>:requested}
            {combined&&<small>{agenciesFor(requested).join(' · ')}</small>}
            {followup&&<small>{followup.reason}<br/>
              <a href={followup.url} target="_blank" rel="noopener noreferrer">{followup.related?followup.related+' 발행 정보':'Google 뉴스 수동 검색'} ↗</a>
            </small>}
          </b>
          <span>{p?.region||'권역 미확인'}</span>
          <span className={p?'dc-on':'dc-off'}>{p?feedLabel(p)+' 등록':'미등록'}</span>
          {observation&&<span className={needsCollectionCheck(row)?'dc-off':undefined}>{p?collectionLabel(row):'해당 없음'}{check?.checkedAt&&<small>확인 {checkedTime(check.checkedAt)}</small>}
            {check?.newestAt&&<small>최신 발행 {checkedTime(check.newestAt)}</small>}</span>}
          <span>{p?.source==='SBS'||p?.source==='한국일보'?<a href={p.source==='SBS'?'https://news.sbs.co.kr/news/rss.do':'https://www.hankookilbo.com/robots.txt'} target="_blank" rel="noopener noreferrer">{rightsNote(p.source)} ↗</a>:rightsNote(p?.source)}</span>
        </div>;
      })}
      {!visible.length&&<p>조건에 맞는 매체가 없습니다. <button onClick={reset}>필터 초기화</button></p>}
      {visible.length>limit&&<button className="dc-more" disabled={!interactive} onClick={()=>setLimit(limit+30)}>더 보기 · {limit}/{visible.length}</button>}
    </section>
  </div>;
}
