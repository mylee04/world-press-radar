'use client';

import { WorkTitle } from './work-ui';
import { useEffect, useState } from 'react';
import { useCustomerAccess } from './customer-access-provider';
import { PressEvaluation } from './press-evaluation';
import { PressClipping } from './press-clipping';
import { PressBroadcast } from './press-broadcast';
import { AgencyAcceptance } from './agency-acceptance';
import { kst } from '@/lib/foreign-monitor';
import { csvCell } from '@/lib/press-match';
import { csvTemplate, parseReference, parseObserved, parseReceipts, referenceMaxBytes } from '@/lib/press-reference';
import { agencies } from '@/lib/agency-trial';
import type {AgencyId} from '@/lib/agency-presets';
import { batchCsv, compare, evidenceKeys, liveInput, mediaNames, outcomes, period, qualityCsv, ratio, type QualityReport } from '@/lib/press-quality';
import type { EvidenceResult } from '@/lib/press-observation';
import replay from '@/data/press-trial-replay.json';
import pilot from '@/data/press-quality-gunpo.json';

type Profile={id:string;name:string;input:string};
type FileType='reference'|'observed'|'receipts';
const fields={reference:'정답 기사 목록',observed:'수집·선별 기록',receipts:'예정 회차·접수 대장'};
const types=Object.keys(fields) as FileType[];
const time=(at:number)=>new Date(at+9*3600000).toISOString().slice(0,23).replace('T',' ');
function download(text:string,name:string){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
  a.download=name+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function Metric({name,metric,caption}:{name:string;metric:ReturnType<typeof ratio>;caption:string}){
  return <div><dt>{name}</dt><dd>{metric.label}</dd>
    <span>{metric.total?metric.value+' / '+metric.total:'분모 없음'} · {caption}</span></div>;
}
function pilotCsv(labelsOnly:boolean){
  const table=[['기관','매체유형','매체명','발행시각','기사ID','관련여부',...(labelsOnly?[]:['제목 재시험','정답 판단 근거','모델','범위'])],
    ...pilot.data.map(r=>[pilot.agency,'웹',r.source,r.published,r.url,r.related?'관련':'무관',
      ...(labelsOnly?[]:[r.match==='exclude'?'제외':'선정',r.reason,pilot.model,'12건 제목 사후 대조 · 실제 수집 및 납품 제외'])])];
  return '\uFEFF'+table.map(r=>r.map(csvCell).join(',')).join('\r\n');
}
const kinds:Record<string,string>={candidate:'추천',review:'검토',exclude:'제외'};
function Replay(){
  const [agency,setAgency]=useState<AgencyId>('chungnam');
  const [batch,setBatch]=useState<'test'|'holdout'>('test');
  const rows=replay.results.filter(r=>r.agency===agency&&r.batch===batch);
  const related=rows.filter(r=>r.related).length;
  const day=rows[0].published.slice(0,10);
  const name=agencies[agency].name;
  function csv(labelsOnly:boolean){
    const header=['기관','매체유형','매체명','발행시각','기사ID','관련여부'];
    const list=[labelsOnly?header:[...header,'이전','개선 후','개선 후 규칙만','판정 근거','버전','모델'],
      ...rows.map(r=>[agency==='gunpo'?'군포시 언론 동향 · 내부 시범':'충청남도 도정 · 내부 시범','웹',r.source,r.published,r.url,
        r.related?'관련':'무관',...(labelsOnly?[]:[kinds[r.before],kinds[r.after],kinds[r.keyword],r.reason,replay.version,replay.model])])];
    download('\uFEFF'+list.map(line=>line.map(csvCell).join(',')).join('\r\n'),name+'-'+(labelsOnly?'정답표':'선별비교')+'-'+day);
  }
  const metrics=([['before','기존 조건'],['after','개선 조건'],['keyword','개선 조건 · 규칙만']] as const).map(([field,label])=>{
    const selected=rows.filter(r=>r[field]!=='exclude');
    const hit=selected.filter(r=>r.related).length;
    return {label,hit,miss:related-hit,fp:selected.length-hit,recall:ratio(hit,related),precision:ratio(hit,selected.length)};
  });
  return <section className="pq-example">
    <div className="fm-eyebrow">지정 매체 웹 기사 · 48건</div>
    <h2>기관별 제목 선별 전후 비교</h2>
    <div className="fm-line">
      <label>시험 기관<select value={agency} onChange={e=>setAgency(e.target.value as AgencyId)}>
        <option value="chungnam">충청남도</option><option value="gunpo">군포시</option></select></label>
      <label>표본 선택<select value={batch} onChange={e=>setBatch(e.target.value as typeof batch)}>
        <option value="test">12월 30일 · 개선에 사용</option><option value="holdout">12월 29일 · 별도 표본</option></select></label>
    </div>
    <p>{day} KST · {new Set(rows.map(r=>r.source)).size}개 매체 · 관련 {related}건 · 무관 {rows.length-related}건</p>
    <div className="pq-table"><table><caption>{name} · 추천과 검토를 합쳐 계산</caption><thead><tr>
      {['조건','관련 검출','누락','오탐','재현율','정밀도'].map(k=><th key={k}>{k}</th>)}</tr></thead>
      <tbody>{metrics.map(m=><tr key={m.label}><th>{m.label}</th><td>{m.hit}/{related}</td><td>{m.miss}</td><td>{m.fp}</td><td>{m.recall.label}</td><td>{m.precision.label}</td></tr>)}</tbody>
    </table></div>
    <p>프로그램 판정을 보기 전에 원문과 공개 자료로 분류했습니다. 기관 담당자가 확정한 정답이나 전체 매체 실적이 아닙니다. 같은 이슈의 다른 기사도 각각 셉니다.</p>
    <p>기존 프로필과 새 기본 설정에 같은 제목을 입력했습니다. 새 설정의 AI 사용 여부에 따른 선정 차이는 {rows.filter(r=>(r.keyword==='exclude')!==(r.after==='exclude')).length}건입니다. 본문·보도자료·과거 검수 기록은 입력하지 않았습니다.</p>
    {batch==='test'&&agency==='chungnam'&&<p className="pq-miss">내포신도시 약칭을 검토 단서로 추가하고 대학 명칭을 구별했습니다. 도의 역할이 제목에 드러나지 않는 기사 2건은 여전히 놓쳤습니다.</p>}
    <details><summary>기사별 판정과 검토 근거 {rows.length}건</summary>
      <p>{replay.model} · kr-2 → {replay.version} · 원문은 각 매체에서 열립니다.</p>
      <div className="fm-line"><button onClick={()=>csv(true)}>정답표 CSV</button><button onClick={()=>csv(false)}>전후 비교 CSV</button></div>
      {rows.map(r=><div className="pq-line" key={r.url}>
        <a href={r.url} target="_blank" rel="noopener noreferrer">{r.source} {r.published.slice(11,16)} ↗</a>
        <strong>{r.related?'관련':'무관'} · {kinds[r.before]} → {kinds[r.after]}</strong><span>{r.reason}</span>
      </div>)}
    </details>
    <details><summary>이전 군포시 12건 보기</summary><Pilot/></details>
  </section>;
}
function Pilot(){
  const positive=pilot.data.filter(a=>a.related);
  const picked=pilot.data.filter(a=>a.match!=='exclude');
  const correct=picked.filter(a=>a.related).length;
  const missed=positive.find(a=>a.match==='exclude');
  return <section className="pq-example">
    <div className="fm-head"><div><span className="fm-eyebrow">표본 검증 · 제목 재시험</span><h2>군포시 관련 보도 선별</h2></div>
      <small>{pilot.day} KST · {new Set(pilot.data.map(r=>r.source)).size}개 매체 · {pilot.data.length}건</small></div>
    <dl className="pq-metrics">
      <Metric name="재현율" metric={ratio(correct,positive.length)} caption="관련 기사 중 선정"/>
      <Metric name="정밀도" metric={ratio(correct,picked.length)} caption="선정 기사 중 관련"/>
      <Metric name="오탐률" metric={ratio(picked.length-correct,pilot.data.length-positive.length)} caption="무관 기사를 선정"/>
      <Metric name="선별 누락률" metric={ratio(positive.length-correct,positive.length)} caption="관련 기사를 제외"/>
    </dl>
    <p>원문을 보고 먼저 분류한 소규모 표본을 기존 군포시 프로필에 제목만 넣어 재시험했습니다. 전수조사나 발주기관 인증 자료가 아닙니다. 당시 수집률과 정시 납품률은 이 표본으로 구할 수 없습니다.</p>
    {missed&&<p className="pq-miss"><strong>놓친 사례</strong> · <a href={missed.url} target="_blank" rel="noopener noreferrer">{missed.source} 원문 ↗</a> · {missed.reason} 제목만으로 이 연관성을 잡지 못했습니다.</p>}
    <details><summary>12건의 정답과 선별 근거 보기</summary>
      <p>{pilot.model} · 추가 학습 사례 없이 최초 후보와 검토 대상을 선정으로 계산했습니다. 같은 사안도 다른 매체의 원문은 각각 집계합니다.</p>
      <div className="fm-line"><button onClick={()=>download(pilotCsv(true),'군포시-정답표-'+pilot.day)}>정답표 CSV</button>
        <button onClick={()=>download(pilotCsv(false),'군포시-제목시험-'+pilot.day)}>제목 시험 결과 CSV</button></div>
      {pilot.data.map(r=><div className="pq-line" key={r.url}>
        <a target="_blank" rel="noopener noreferrer" href={r.url}>{r.source} {kst(Date.parse(r.published)).slice(-5)} ↗</a>
        <strong>{r.related?'관련':'무관'} · {r.match==='exclude'?'제외':'선정'}</strong><span>{r.reason}</span></div>)}
    </details>
  </section>;
}
function TrialResult({report:v}:{report:QualityReport}){
  const trial=v.trial!;
  const spec=agencies[trial.id];
  const goals:[string,ReturnType<typeof ratio>,number][]=[
    ['관련 기사 수집',v.total.coverage,99],['재현율',v.total.recall,98],['정밀도',v.total.precision,95],['정시 접수',v.ontime,100],
  ];
  return <div className="pq-trial">
    <h3>{spec.name} 모의 검수 · {spec.deadline} {spec.format}</h3>
    <p>마감이 지난 {v.delivery.total}근무일 중 정답 기사가 있는 날 {trial.sampled}일 · 내부 시험 목표 10일</p>
    <p>지정 매체 {trial.required}곳 중 정답표에 {trial.required-trial.missing.length}곳 등장 · 지면 표본 {trial.print}/{spec.print.length}곳
      {spec.broadcast.length>0&&' · 방송 표본 '+trial.broadcast+'/'+spec.broadcast.length+'곳'}</p>
    {trial.missing.length>0&&<details><summary>표본이 없는 지정 매체 {trial.missing.length}곳</summary><p>{trial.missing.join(' · ')}</p></details>}
    <div className="pq-table"><table><caption>내부 수치 목표와 표본 비교</caption>
      <thead><tr><th>지표</th><th>목표</th><th>결과</th><th>표본 기준</th></tr></thead>
      <tbody>{goals.map(([label,m,target])=><tr key={label}><th>{label}</th><td>{target}%</td><td>{m.label}</td>
        <td>{!m.total?'판단 유보':m.value*100>=m.total*target?'목표 이상':'목표 미만'}</td></tr>)}</tbody>
    </table></div>
    <p>매체 계약 100%와 실제 {spec.format} 여부는 별도 증빙이 필요합니다. 웹 연결이나 전송 서버의 응답만으로 확인할 수 없습니다. 위 비율은 내부 시험 기준입니다.</p>
  </div>;
}
function Result({value:v}:{value:QualityReport}){
  const [problem,setProblem]=useState(false);
  const [limit,setLimit]=useState(12);
  const items=v.items.filter(i=>!problem||['absent','late','rejected','falseAlarm'].includes(i.result));
  const t=v.total;
  return <section className="pq-result" aria-label="검증 결과">
    <div className="fm-head"><h2>{v.agency} · 대조 결과</h2>
      <button onClick={()=>download(qualityCsv(v),'납품검증-'+kst(v.start).slice(0,10))}>근거 포함 CSV</button></div>
    <p>{kst(v.start).slice(0,10)} ~ {kst(v.end-1).slice(0,10)} KST · {v.provenance}</p>
    <p>정답 {v.items.length}건 중 관련 {t.positive}건, 무관 {t.negative}건 · 기간 밖 정답 {v.skipped}건 제외</p>
    {v.warnings.map(msg=><p className="fm-warn" key={msg}>{msg}</p>)}
    {v.trial&&<TrialResult report={v}/>}
    <div className="fm-line">
      {v.items.some(x=>x.seen)&&<button onClick={()=>download(batchCsv(v,'observed'),'수집대장-'+kst(v.start).slice(0,10))}>수집대장 저장</button>}
      {!!v.delivery.total&&<button onClick={()=>download(batchCsv(v,'receipts'),'접수대장-'+kst(v.start).slice(0,10))}>접수대장 저장</button>}
    </div>
    {v.corrections.length>0&&<details><summary>수정 요청부터 재접수까지 · 10분 이내 {v.corrections.filter(c=>c.state==='10분 이내').length}/{v.corrections.length}건</summary>
      {v.corrections.map(c=><p key={c.key}>{c.key} · {time(c.requested)} → {c.received?time(c.received):'접수 미확인'} · {c.state}</p>)}
    </details>}
    <dl className="pq-metrics">
      <Metric name="수집률" metric={t.coverage} caption="관련 정답 중 기간 내 수집"/>
      <Metric name="오탐률" metric={t.falseRate} caption="수집한 무관 기사 중 선정"/>
      <Metric name="누락률" metric={t.miss} caption="관련 정답 중 미수집·제외"/>
      <Metric name="정시 납품률" metric={v.ontime} caption="마감 회차 중 정시 접수"/>
    </dl>
    <p>정밀도 {t.precision.label} · 재현율 {t.recall.label} · 수집 후 재현율 {t.screenRecall.label} · 선정 중 무관 비율 {t.noise.label}</p>
    <p>관련 기사 중 기록 없음 {t.uncollected}건, 기간 후 수집 {t.late}건, 수집 후 제외 {t.fn}건 · 무관 기사 선정 {t.fp}건</p>
    <div className="pq-table"><table><caption>매체 유형별 대조</caption><thead><tr>
      {['유형','정답','관련','수집률','오탐률','누락률','정밀도'].map(k=><th key={k}>{k}</th>)}
    </tr></thead><tbody>{v.groups.map(g=><tr key={g.kind}><th>{mediaNames[g.kind]}</th><td>{g.count}</td><td>{g.positive}</td>
      <td>{g.coverage.label}</td><td>{g.falseRate.label}</td><td>{g.miss.label}</td><td>{g.precision.label}</td></tr>)}</tbody></table></div>
    <details open={v.delivery.total>0&&v.delivery.total<5}><summary>납품 회차 · 정시 {v.delivery.onTime}건 · 지연 {v.delivery.late}건 · 미접수 또는 미확인 {v.delivery.missing}건</summary>
      {v.delivery.rows.slice(0,50).map(s=><div className="pq-line" key={s.key}>
        <strong>{s.key}</strong><span>{s.received&&s.received<=v.now?s.received<=s.due?'정시':'지연':'접수 미확인'}</span>
        <span>마감 {time(s.due)} · {s.received&&s.received<=v.now?'접수 '+time(s.received):s.state}</span>
      </div>)}
      {v.delivery.total>50&&<p>전체 회차는 근거 CSV에서 확인하세요.</p>}
    </details>
    <details><summary>기사별 대조 내역 {v.items.length}건</summary>
      <label className="fm-check"><input type="checkbox" checked={problem} onChange={e=>{setProblem(e.target.checked);setLimit(12);}}/>누락·오탐만 보기 ({t.miss.value+t.fp}건)</label>
      {items.slice(0,limit).map(({ref,seen,result})=><div className="pq-line" key={ref.id}>
        <span>{ref.source} · {kst(ref.published)}</span><strong>{outcomes[result]}</strong>
        <span>{ref.kind==='web'?<a href={ref.id} target="_blank" rel="noopener noreferrer">{ref.id}</a>:ref.id.split(':').slice(2).join(':')}
          {seen&&' · 수집 '+kst(seen.collected)}</span></div>)}
      {limit<items.length&&<button onClick={()=>setLimit(limit+30)}>더 보기</button>}
    </details>
  </section>;
}

const endpoint='/api/customer/press/?scope=quality';
async function api<T,>(data?:object):Promise<T>{
  const response=await fetch(endpoint,{cache:'no-store',...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
  const value=await response.json().catch(()=>null);
  if(!response.ok||!value)throw Error(value?.message||'운영 기록을 읽지 못했습니다.');
  return value;
}
async function read<T,>(files:File[]|undefined,parse:(text:string)=>T[]){
  if(!files?.length||files.length>31||files.reduce((n,f)=>n+f.size,0)>referenceMaxBytes)
    throw Error('항목마다 CSV 1~31개, 합계 10MB까지 선택하세요.');
  const rows:T[]=[];
  for(const file of files){
    const part=parse(await file.text());
    if(part.length+rows.length>30000)throw Error('항목마다 합계 3만 행까지 대조할 수 있습니다.');
    rows.push(...part);
  }
  return rows;
}
function ComparisonForm({signedIn}:{signedIn:boolean}){
  const [profiles,setProfiles]=useState<Profile[]>([]);
  const [profileId,setId]=useState('');
  const [from,setFrom]=useState('');
  const [through,setThrough]=useState('');
  const [files,setFiles]=useState<Partial<Record<FileType,File[]>>>({});
  const [trial,setTrial]=useState<AgencyId|''>('');
  const spec=trial?agencies[trial]:undefined;
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [report,setReport]=useState<QualityReport>();
  const profile=profiles.find(p=>p.id===profileId);
  useEffect(()=>{
    let live=true;
    if(signedIn)api<{profiles:Profile[]}>().then(v=>{if(live)setProfiles(v.profiles);}).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[signedIn]);
  async function evaluate(){
    setError('');setReport(undefined);setBusy(true);
    try{
      const {start,end}=period(from,through);
      const gold=await read(files.reference,parseReference);
      const agency=gold[0].agency;
      const slots=files.receipts?.length?await read(files.receipts,parseReceipts):[];
      if(profile){
        if(agency!==profile.name.normalize('NFKC').trim().replace(/\s+/gu,' '))throw Error('정답표의 기관 칸에 선택한 프로필 이름을 그대로 입력하세요.');
        const keys=await evidenceKeys(profile.id,gold);
        const proof=await api<EvidenceResult>({action:'quality',id:profile.id,keys});
        if(proof.profile!==profile.id||proof.name!==profile.name)throw Error('프로필이 변경됐습니다. 다시 확인하세요.');
        setReport(compare({...liveInput(gold,{...proof,name:agency},start,end,slots.length?slots:undefined),trial:trial||undefined}));
      }else{
        const observations=await read(files.observed,parseObserved);
        setReport(compare({agency,start,end,now:Date.now(),gold,observations,slots,trial:trial||undefined,
          provenance:'사용자 제공 CSV · 수집·선정 및 접수 대장 기준',warnings:[]}));
      }
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  return <section className="pq-form">
    <h2>기관별 기록 대조</h2>
    <p>같은 기관·기간의 정답표와 실제 처리 기록을 비교합니다. 미수집 기사와 무관한 기사도 독립적으로 검토해 정답표에 넣으세요. 납품대장에는 접수에 실패했거나 보내지 못한 회차도 모두 포함하세요.</p>
    <form onSubmit={e=>{e.preventDefault();void evaluate();}} onChange={()=>{setError('');setReport(undefined);}}>
      <fieldset disabled={busy}>
        <label>과업 기준<select value={trial} onChange={e=>setTrial(e.target.value as AgencyId|'')}>
          <option value="">일반 대조 · 대장에 기록한 회차</option>
          <option value="gunpo">군포시 · 07:00 전자책 뷰어</option>
          <option value="chungnam">충청남도 · 06:30 스크랩 파일</option>
        </select></label>
        {spec&&<div className="pq-trial">
          <strong>{spec.name} · 전날 보도자료 대조 후 {spec.deadline}까지 {spec.format}</strong>
          <p>2027년 평일 중 공휴일을 뺀 조간 1회 기준입니다. 마감 시각이 같은 접수 기록을 연결하고, 대장에 빠진 예정 회차도 미확인으로 셉니다.</p>
          <details><summary>지정 매체와 과업지시서</summary>
            <p>신문 · {spec.print.join(' · ')}</p>
            {!!spec.broadcast.length&&<p>방송 · {spec.broadcast.join(' · ')}</p>}
            {!!spec.web.length&&<p>뉴스서비스 · {spec.web.join(' · ')}</p>}
            {(trial==='gunpo'?[2,3]:[3]).map(seq=><a key={seq} target="_blank" rel="noopener noreferrer"
              href={'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo='+spec.notice+'&bidPbancOrd=000&fileSeq='+seq+'&fileType=&prcmBsneSeCd=03'}>나라장터 첨부 {seq} ↗　</a>)}
          </details>
        </div>}
        <div className="pq-grid">
          <label>대조 기준<select value={profileId} onChange={e=>setId(e.target.value)}>
            <option value="">보유한 CSV 파일</option>
            {profiles.map(p=><option value={p.id} key={p.id}>운영 · {p.name}</option>)}
          </select></label>
          <label>발행 시작일 (KST)<input required type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
          <label>종료일 포함 (KST)<input required type="date" value={through} onChange={e=>setThrough(e.target.value)}/></label>
        </div>
        {profile?<p>기관명은 ‘{profile.name}’으로 맞추세요. 정답표의 웹 주소를 프로필별 해시로 변환해 서버와 대조합니다. 정답 판정과 파일 원본은 전송하지 않습니다. 운영 기록은 최근 7일·최대 10만 건이며 검수 전 최초 후보와 검토 대상을 선정으로 봅니다.</p>:
          <p>CSV 대조는 이 브라우저에서만 처리합니다. {signedIn?(profiles.length?'목록에서 운영 프로필도 선택할 수 있습니다.':'운영 대조는 등록한 선별 프로필이 필요합니다.'):<a href="/access/">운영 프로필로 대조하려면 로그인하세요.</a>}</p>}
        <div className="pq-grid pq-files">
          {types.filter(t=>t!=='observed'||!profile).map(t=><div key={t}>
            <label>{fields[t]}{t==='receipts'?' (선택)':''}
              <input type="file" multiple accept=".csv,text/csv" required={t!=='receipts'} onChange={e=>setFiles({...files,[t]:Array.from(e.target.files??[])})}/>
            </label>
            <button type="button" onClick={()=>download(csvTemplate(t,profile?.name??''),fields[t]+'-양식')}>{fields[t]} 양식</button>
          </div>)}
        </div>
        <p>10근무일 검증은 운영 기록이 만료되기 전에 기간별로 대조하고 수집·접수대장을 저장하세요. 보유한 CSV 파일에서 날짜가 겹치지 않는 여러 파일을 한 번에 선택할 수 있습니다. 중복 기사와 회차는 입력 오류로 표시합니다.</p>
        <details><summary>입력 기준과 계산 방법</summary>
          <p>UTF-8 CSV · 항목별 총 10MB, 3만 행까지 (운영은 웹 5천 건까지). 예시 행을 실제 데이터로 교체하세요. 파일마다 기관명은 하나만 사용합니다. 날짜와 시각은 한국 시각 또는 시간대가 포함된 ISO 형식입니다.</p>
          <p>웹은 원문 URL, 지면·방송은 매체명과 고유 기사 코드로 맞춥니다. 두 파일에서 같은 코드를 쓰세요. 방송은 자막 한 줄이 아닌 보도 한 건씩 기록합니다. 납품대장은 선택 시 운영 기록을 대체합니다.</p>
          <p>기사 발행일과 수집일이 모두 기간 안에 있어야 수집으로 봅니다. 종료일 다음 날 0시부터는 제외합니다. 정답표에 없는 기사는 판정에 쓰지 않습니다. 접수 시각이 마감과 같거나 빠른 회차만 정시입니다. 승인과 전송 시도는 접수로 계산하지 않습니다.</p>
        </details>
        <button className="fm-primary" type="submit">{busy?'대조하는 중':'검증 결과 계산'}</button>
      </fieldset>
    </form>
    {error&&<p className="fm-warn" role="alert">{error}</p>}
    {report&&<Result value={report}/>}
  </section>;
}
export function PressQuality(){
  const {hasToken,isReady}=useCustomerAccess();
  return <div className="fm pq">
    <WorkTitle section="업무 도구">기사 선별과 납품 검증</WorkTitle>
    <PressClipping/>
    <PressBroadcast/>
    {isReady&&<AgencyAcceptance key={'trial-'+hasToken} download={download}/>}
    {isReady&&<ComparisonForm signedIn={hasToken} key={String(hasToken)}/>}
    <details className="pq-examples">
      <summary>국내 기사 선별 시험 기록</summary>
      <Replay/>
    </details>
    <details className="pq-examples">
      <summary>외신 선별 모의 평가</summary>
      <PressEvaluation/>
    </details>
  </div>;
}
