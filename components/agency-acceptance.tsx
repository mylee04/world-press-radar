'use client';

import { useEffect, useRef, useState } from 'react';
import {
  acceptanceCsv, attachment, clockLabel, evaluateItem, scenarios, verdicts,
  type TrialEntries, type TrialEntry,
} from '@/lib/agency-acceptance';
import styles from './agency-acceptance.module.css';

type Props={download:(text:string,name:string)=>void};

export function AgencyAcceptance({download}:Props){
  const panel=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    function reveal(){
      if(location.hash==='#agency-acceptance'&&panel.current){
        panel.current.open=true;
        panel.current.scrollIntoView({block:'start'});
      }
    }
    reveal();
    window.addEventListener('hashchange',reveal);
    return ()=>window.removeEventListener('hashchange',reveal);
  },[]);
  const [selected,setSelected]=useState(scenarios[0].notice);
  const [records,setRecords]=useState<Record<string,TrialEntries>>({});
  const [clearing,setClearing]=useState(false);
  const scenario=scenarios.find(s=>s.notice===selected)!;
  const entries=records[selected]??{};
  const results=scenario.items.map(item=>evaluateItem(item,entries[item.name]));
  const count=(key:TrialEntry['status'])=>results.filter(v=>v.result===key).length;
  function change(name:string,patch:Partial<TrialEntry>){
    const updated=Date.now();
    setClearing(false);
    setRecords(prev=>({...prev,[selected]:{...prev[selected],[name]:{
      status:'open',evidence:'',observed:'',...prev[selected]?.[name],...patch,updated,
    }}}));
  }
  return <details ref={panel} className={styles.panel} id="agency-acceptance">
    <summary>발주기관별 과업 모의 검수 · {scenarios.length}개 기관</summary>
    <div className={styles.header}>
      <label>2027년 사업 표본
        <select value={selected} onChange={e=>{setSelected(e.target.value);setClearing(false);}}>
          {scenarios.map(s=><option key={s.notice} value={s.notice}>{s.agency}</option>)}
        </select>
      </label>
      <a href={attachment(scenario)} target="_blank" rel="noopener noreferrer">
        {selected} · 나라장터 첨부 {scenario.file} ↗
      </a>
    </div>
    <p>공고에서 고른 일부 과업을 직접 시험해 기록하세요. 시각은 같은 시험일의 한국 시각입니다. 전달 경로가 여러 개라면 마지막 완료 시각을 넣으세요.</p>
    <p>근거에는 비식별 기록 번호나 점검 메모만 남기세요. 기사 원문, 개인정보, 계정 정보는 입력하지 마세요. 이 화면을 떠나면 기록이 사라집니다.</p>
    <div className={styles.counts} role="status">
      <b>{scenario.agency}</b>
      <span>미확인 {count('open')}건</span>
      <strong>미충족 {count('miss')}건</strong>
      <span>모의 충족 {count('met')}건</span>
    </div>
    {scenario.items.map((item,i)=>{
      const entry=entries[item.name];
      const {result,reason}=results[i];
      return <fieldset key={selected+item.name} className={styles.item}>
        <legend>{item.name} {clockLabel(item)}</legend>
        <p>{item.task}</p>
        <div className={styles.inputs}>
          <label>사용자 판정
            <select value={entry?.status??'open'} onChange={e=>change(item.name,{status:e.target.value as TrialEntry['status']})}>
              {Object.entries(verdicts).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          {item.due&&<label>완료 시각 (KST)
            <input type="time" step="1" value={entry?.observed??''} onChange={e=>change(item.name,{observed:e.target.value})}/>
          </label>}
          <label>시험 근거
            <input type="text" maxLength={140} autoComplete="off" placeholder="기록 번호 또는 메모"
              value={entry?.evidence??''} onChange={e=>change(item.name,{evidence:e.target.value})}/>
          </label>
        </div>
        {reason&&<div className={styles.reason} data-outcome={result} role="status">{verdicts[result]} · {reason}</div>}
      </fieldset>;
    })}
    <p>근거를 입력하고 마감이 있는 항목은 시각 조건도 충족해야 모의 충족으로 집계합니다. 사용자가 기록한 내부 점검이며 실제 납품이나 발주기관의 검수 결과를 증명하지 않습니다.</p>
    <div className="fm-line">
      <button type="button" className="fm-primary" onClick={()=>download(acceptanceCsv(scenario,entries),scenario.agency+'-모의검수-'+selected)}>선택 기관 검수표 CSV</button>
      {clearing?<><span>{scenario.agency} 기록을 지울까요?</span>
        <button type="button" onClick={()=>{setRecords(prev=>({...prev,[selected]:{}}));setClearing(false);}}>삭제 확인</button>
        <button type="button" onClick={()=>setClearing(false)}>취소</button></>:
        <button type="button" disabled={!Object.keys(entries).length} onClick={()=>setClearing(true)}>선택 기관 초기화</button>}
    </div>
  </details>;
}
