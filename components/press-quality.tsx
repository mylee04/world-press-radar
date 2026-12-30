'use client';

import { useEffect, useState } from 'react';
import { useCustomerAccess } from './customer-access-provider';
import { PressClipping } from './press-clipping';
import { PressBroadcast } from './press-broadcast';
import { kst } from '@/lib/foreign-monitor';
import { csvCell } from '@/lib/press-match';
import { csvTemplate, parseReference, parseObserved, parseReceipts, referenceMaxBytes } from '@/lib/press-reference';
import { compare, evidenceKeys, liveInput, mediaNames, outcomes, period, qualityCsv, ratio, type QualityReport } from '@/lib/press-quality';
import type { EvidenceResult } from '@/lib/press-observation';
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
async function read(file:File){
  if(file.size>referenceMaxBytes)throw Error('CSV 파일은 각각 10MB까지 읽습니다.');
  return file.text();
}
function ComparisonForm({signedIn}:{signedIn:boolean}){
  const [profiles,setProfiles]=useState<Profile[]>([]);
  const [profileId,setId]=useState('');
  const [from,setFrom]=useState('');
  const [through,setThrough]=useState('');
  const [files,setFiles]=useState<Partial<Record<FileType,File>>>({});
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
      const gold=parseReference(await read(files.reference!));
      const agency=gold[0].agency;
      const slots=files.receipts?parseReceipts(await read(files.receipts)):[];
      if(profile){
        if(agency!==profile.name.normalize('NFKC').trim().replace(/\s+/gu,' '))throw Error('정답표의 기관 칸에 선택한 프로필 이름을 그대로 입력하세요.');
        const keys=await evidenceKeys(profile.id,gold);
        const proof=await api<EvidenceResult>({action:'quality',id:profile.id,keys});
        if(proof.profile!==profile.id||proof.name!==profile.name)throw Error('프로필이 변경됐습니다. 다시 확인하세요.');
        setReport(compare(liveInput(gold,{...proof,name:agency},start,end,slots.length?slots:undefined)));
      }else{
        const observations=parseObserved(await read(files.observed!));
        setReport(compare({agency,start,end,now:Date.now(),gold,observations,slots,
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
              <input type="file" accept=".csv,text/csv" required={t!=='receipts'} onChange={e=>setFiles({...files,[t]:e.target.files?.[0]})}/>
            </label>
            <button type="button" onClick={()=>download(csvTemplate(t,profile?.name??''),fields[t]+'-양식')}>{fields[t]} 양식</button>
          </div>)}
        </div>
        <details><summary>입력 기준과 계산 방법</summary>
          <p>UTF-8 CSV · 파일당 10MB, 3만 행까지 (운영은 웹 5천 건까지). 예시 행을 실제 데이터로 교체하세요. 파일마다 기관명은 하나만 사용합니다. 날짜와 시각은 한국 시각 또는 시간대가 포함된 ISO 형식입니다.</p>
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
    <div className="fm-head"><div><div className="fm-eyebrow">Quality assessment</div><h1>기사 선별과 납품 검증</h1></div>
      <a href="/monitor/match/">기관별 선별로 돌아가기</a></div>
    {isReady&&<ComparisonForm signedIn={hasToken} key={String(hasToken)}/>}
    <Pilot/>
    <h2>지면·방송 자료 검토</h2>
    <p>사용 권한이 있는 파일을 이 기기에서만 검토합니다. 지면 공급과 방송 실시간 수신은 포함되지 않습니다.</p>
    <PressClipping/>
    <PressBroadcast/>
  </div>;
}
