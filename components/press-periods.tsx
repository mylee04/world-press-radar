'use client';
import {useState} from 'react';
import type {AnalysisBoard,Study} from '@/lib/press-analysis';
import {kst} from '@/lib/foreign-monitor';
import {periodCsv,periodDays,periodReport,periodView,spans,startPeriod,type Span} from '@/lib/press-periods';
import styles from './press-periods.module.css';

type Props={board:AnalysisBoard;kind:Study['kind'];current?:Study;demo:boolean;update:(cmd:Record<string,unknown>)=>void};
const names=new Intl.DisplayNames('ko',{type:'region'});

export function PressPeriods({board,kind,current,demo,update}:Props){
  const [month,setMonth]=useState(()=>kst(board.now).slice(0,7));
  const [span,setSpan]=useState<Span>('month');
  const [group,setGroup]=useState('');
  const manager=!demo&&board.access==='manager';
  const source=demo?board.studies.map(s=>periodView(startPeriod(s,board.now),s)):(board.periods??[]);
  const records=source.filter(r=>r.kind===kind);
  const agency=kind==='release';
  const groups=[...new Set(records.map(r=>agency?r.agency:r.profiles[0]))];
  const selected=groups.includes(group)?group:'';
  const profile=(id:string)=>board.profiles.find(p=>p.id===id)?.name??'미확인';
  const name=(key:string)=>agency?key:profile(key);
  const label=(agency?'보도자료':'정책')+' · '+(selected?name(selected):'전체');
  const active=records.some(r=>r.id===current?.id);
  const report=periodReport(records.filter(r=>!selected||selected===(agency?r.agency:r.profiles[0])),
    month||kst(board.now).slice(0,7),span,board.now);
  const {total,items,daily,countries}=report;
  const download=()=>{
    const href=URL.createObjectURL(new Blob([periodCsv(report,label,demo)],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');
    a.href=href;a.download=(demo?'가상예시-':'')+spans[span]+'-'+(agency?'보도자료':'정책')+'-'+report.from+'.csv';
    a.click();setTimeout(()=>URL.revokeObjectURL(href),1500);
  };
  return <details className={styles.wrap} id="period-report">
    <summary>정기 보고서 <span>월간 · 분기 · 반기 · 연간</span></summary>
    {manager&&current&&<div className={styles.track}>
      <b>{current.name}</b>
      {active?<span>정기 집계 중</span>:<button onClick={()=>{
        if(!window.confirm('이 분석의 통계를 종료 후 '+periodDays+'일까지 남길까요? 날짜별 판정 수, 국가별 확정 건수, 분석 구간, 프로필 식별값과 보도자료 배포 기관명을 보관합니다.'))return;
        setMonth(kst(current.start).slice(0,7));setGroup('');
        update({op:'track',id:current.id,revision:current.revision});
      }}>이 분석을 정기 집계에 포함</button>}
    </div>}
    <p>선택한 분석의 판정을 기사 발행일(KST)로 합산합니다. 같은 기사가 여러 분석에 포함되면 각각 셉니다. 미등록 기간이나 만료된 자료를 소급해 채우지 않습니다.</p>
    {!demo&&<p>관리자가 포함한 분석만 집계합니다. 제목·링크와 검수자 정보는 정기 통계에 저장하지 않습니다. 통계는 분석 종료 후 {periodDays}일까지 보관합니다.</p>}
    <div className={styles.filters}>
      <label>집계 단위<select value={span} onChange={e=>setSpan(e.target.value as Span)}>
        {Object.entries(spans).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select></label>
      <label>기준 월<input type="month" min="2000-01" max={kst(board.now).slice(0,7)} value={month} onChange={e=>{
        if(/^20\d\d-(0[1-9]|1[0-2])$/.test(e.target.value)&&e.target.value<=kst(board.now).slice(0,7))setMonth(e.target.value);
      }}/></label>
      <label>{agency?'배포 기관':'첫 번째 선별 프로필'}<select value={selected} onChange={e=>setGroup(e.target.value)}>
        <option value="">전체</option>{groups.map(g=><option key={g} value={g}>{name(g)}</option>)}
      </select></label>
      <button type="button" disabled={!daily.length} onClick={download}>정기 보고서 CSV</button>
    </div>
    <div className={styles.dates}>{demo?'가상 예시 · ':''}{report.from} ~ {report.last} · 분석 {items.length}개 · 판정 대상이 있는 날 {daily.length}일</div>
    {!daily.length?<p role="status">이 기간에 집계한 기사가 없습니다. 조회한 기간과 등록한 분석을 확인하세요.</p>:<>
      <dl><div><dt>관련 확정</dt><dd>{total.confirmed}건</dd></div><div><dt>검토 대기</dt><dd>{total.pending}건</dd></div><div><dt>제외</dt><dd>{total.rejected}건</dd></div></dl>
      {!!countries.length&&<p><b>매체 소재국별 확정</b>　{countries.map(([code,n])=>(code==='ZZ'?'국가 미상':names.of(code))+' '+n+'건').join(' · ')}</p>}
      <details><summary>발행일별 판정</summary>
        <div className={styles.scroll}><table><thead><tr><th>발행일</th><th>확정</th><th>대기</th><th>제외</th></tr></thead>
          <tbody>{daily.map(d=><tr key={d.date}><th>{d.date}</th><td>{d.confirmed}</td><td>{d.pending}</td><td>{d.rejected}</td></tr>)}</tbody>
        </table></div>
      </details>
    </>}
    {!!(report.partial||report.ongoing)&&<p className="an-warning">일부 자료 {report.partial}개 · 분석 기간 진행 중 {report.ongoing}개. 판정 변경 또는 수집 한도에 따라 합계가 달라질 수 있습니다.</p>}
    {manager&&!!items.length&&<details><summary>포함한 분석과 집계 삭제</summary>
      {items.map(r=><div key={r.id} className={styles.track}>
        <span>{r.agency||profile(r.profiles[0])} · {kst(r.start)} ~ {kst(r.end)} · {board.studies.find(s=>s.id===r.id)?.name??'원자료 만료'} · {r.id.slice(0,8)}</span>
        <button onClick={()=>{if(window.confirm('선택한 분석의 모든 기간 통계를 삭제할까요? 만료된 자료는 복구할 수 없습니다.'))update({op:'forget',id:r.id,enabled:r.enabled});}}>집계 삭제</button>
      </div>)}
    </details>}
  </details>;
}
