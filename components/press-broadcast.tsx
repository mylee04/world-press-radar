'use client';

import { useEffect, useRef, useState } from 'react';
import { kst } from '@/lib/foreign-monitor';
import { broadcastExcelMime, broadcastXlsx } from '@/lib/press-broadcast-xlsx';
import {
  broadcastCsv, localTime, maxSubtitleBytes, parseCode, parseSubtitles, searchSubtitles, timeCode,
  type Cue, type Hit, type Program, type VerifiedStory,
} from '@/lib/press-broadcast';

type Session={program:Program; cues:Cue[]; hits:Hit[]};
const format=(start:number,ms:number)=>kst(start+ms)+' KST';
const value=(form:FormData,k:string)=>String(form.get(k)||'').trim();
const span=(item:Hit|VerifiedStory)=>timeCode(item.start)+' ~ '+timeCode(item.end);

function Player({hit}:{hit?:Hit}){
  const video=useRef<HTMLVideoElement>(null);
  const [url,setUrl]=useState('');
  const [problem,setProblem]=useState('');
  const [ready,setReady]=useState(false);
  const [reading,setReading]=useState(false);
  const [file,setFile]=useState<File>();
  useEffect(()=>{
    if(!file)return;
    let live=true;
    let objectUrl='';
    setReading(true);
    // Only attach a local media container, never a streaming manifest or URL.
    void file.slice(0,12).arrayBuffer().then(raw=>{
      if(!live)return;
      const b=new Uint8Array(raw);
      const webm=/\.webm$/i.test(file.name)&&b[0]===26&&b[1]===69&&b[2]===223&&b[3]===163;
      const mp4=/\.mp4$/i.test(file.name)&&String.fromCharCode(...b.slice(4,8))==='ftyp';
      if(!webm&&!mp4)throw Error();
      objectUrl=URL.createObjectURL(file.slice(0,file.size,mp4?'video/mp4':'video/webm'));
      setUrl(objectUrl);
    }).catch(()=>{if(live)setProblem('로컬 MP4 또는 WebM 파일을 확인하세요.');})
      .finally(()=>{if(live)setReading(false);});
    return ()=>{live=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[file]);
  function seek(){
    const v=video.current;
    if(!v||!hit)return;
    if(!Number.isFinite(v.duration)||hit.start/1000>=v.duration){
      setProblem('해당 시점이 영상 범위를 벗어납니다. 원본의 시작 시각을 확인하세요.');return;
    }
    setProblem('');v.pause();v.currentTime=hit.start/1000;
  }
  return <div className="bc-player">
    <label>같은 방송의 로컬 영상 (선택)
      <input type="file" disabled={reading} accept=".mp4,.webm" onChange={e=>{
        const next=e.target.files?.[0];
        if(!next)return;
        setFile(next);setUrl('');setReady(false);setProblem('');e.target.value='';
      }}/>
    </label>
    {url&&<>
      <video key={url} controls playsInline preload="metadata" ref={video} src={url}
        onLoadedMetadata={()=>setReady(true)} onError={()=>{setReady(false);setProblem('이 브라우저에서 재생할 수 없습니다.');}}/>
      <div className="fm-line">
        <button type="button" onClick={seek} disabled={!ready||!hit}>영상에서 이 구간으로 이동</button>
        <button type="button" onClick={()=>{setFile(undefined);setUrl('');setReady(false);setProblem('');}}>영상 닫기</button>
      </div>
    </>}
    {problem&&<p role="alert" className="fm-warn">{problem}</p>}
  </div>;
}

function Review({session}:{session:Session}){
  const {program,cues,hits}=session;
  const [index,setIndex]=useState(0);
  const [stories,setStories]=useState<VerifiedStory[]>([]);
  const selected=stories.filter(story=>story.selected).length;
  const [problem,setProblem]=useState('');
  const hit=hits[index];
  const move=(to:number)=>{setIndex(to);setProblem('');};
  function add(form:HTMLFormElement){
    setProblem('');
    try{
      const data=new FormData(form);
      const start=parseCode(value(data,'start')),end=parseCode(value(data,'end'));
      if(start>=hit.end||end<=hit.start)throw Error('확인한 보도 범위가 검색한 구간과 겹쳐야 합니다.');
      const choice=value(data,'choice');
      if(!data.has('verified')||!['yes','no'].includes(choice))throw Error('실제 보도 단위와 선정 여부를 확인하세요.');
      const story={start,end,selected:choice==='yes',code:value(data,'code'),collected:localTime(value(data,'collected'))};
      const next=[...stories,story];
      broadcastCsv(program,next,Date.now());
      setStories(next);
      form.reset();
    }catch(e){setProblem((e as Error).message);}
  }
  function download(kind:'csv'|'xlsx'){
    setProblem('');
    try{
      const file=kind==='xlsx'
        ?new Blob([broadcastXlsx(program,stories,Date.now())],{type:broadcastExcelMime})
        :new Blob([broadcastCsv(program,stories,Date.now())],{type:'text/csv;charset=utf-8'});
      const a=document.createElement('a');
      a.href=URL.createObjectURL(file);
      a.download=kind==='xlsx'?'선정-방송-목록.xlsx':'방송-검수-수집로그.csv';
      a.click();window.setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    }catch(e){setProblem((e as Error).message);}
  }
  return <div className="bc-review">
    <strong>{program.agency} / {program.source} / {program.name} / {format(program.start,0)}</strong>
    <p role="status">자막 {cues.length}개에서 검색 구간 {hits.length}개를 찾았습니다. 검색 구간 수는 보도 건수와 다릅니다.</p>
    {hit&&<>
      <div className="fm-line">
        <button type="button" onClick={()=>move(index-1)} disabled={index===0}>이전 구간</button>
        <span>{index+1} / {hits.length}</span>
        <button type="button" onClick={()=>move(index+1)} disabled={index+1===hits.length}>다음 구간</button>
        <b>{span(hit)}</b>
      </div>
      <p>검색어 {hit.words.join(', ')} / {format(program.start,hit.start)}</p>
      <div className="bc-cues" key={index}>
        {cues.slice(Math.max(hit.first-1,0),hit.last+2).map((cue,i)=>{
          const n=i+Math.max(hit.first-1,0);
          return <div key={n} className={n>=hit.first&&n<=hit.last?'bc-match':''}>
            <time>{timeCode(cue.start)}</time> {cue.text}
          </div>;
        })}
      </div>
      <Player hit={hit}/>
      <details key={'verify'+index}>
        <summary>개별 보도 검수</summary>
        <p>방송 전체에서 같은 기사는 한 번만 기록하세요. 구간은 보도의 실제 시작과 끝으로 조정하고 정답 목록과 동일한 방송사명과 고유 기사 코드를 입력하세요.</p>
        <form onSubmit={e=>{e.preventDefault();add(e.currentTarget);}}>
          <div className="bc-fields">
            <label>보도 시작<input name="start" required defaultValue={timeCode(hit.start)} maxLength={12}/></label>
            <label>보도 종료<input name="end" required defaultValue={timeCode(hit.end)} maxLength={12}/></label>
            <label>고유 기사 코드<input name="code" required maxLength={300} placeholder="예시) 아침뉴스-20261201-0600-01"/></label>
            <label>실제 수집 시각 (KST)<input type="datetime-local" step="1" name="collected" required/></label>
            <label>선정 여부<select name="choice" defaultValue="" required>
              <option value="">선택</option><option value="yes">선정</option><option value="no">제외</option>
            </select></label>
          </div>
          <label className="fm-check"><input type="checkbox" name="verified" required/>원 방송에서 한 건의 보도 범위와 수집 기록을 확인했습니다.</label>
          <button type="submit">보도 기록 추가</button>
        </form>
      </details>
      {problem&&<p role="alert" className="fm-warn">{problem}</p>}
      <div aria-live="polite">
        {stories.map((s,i)=><div className="fm-line" key={s.code}>
          <span>{s.code} / {span(s)} / {s.selected?'선정':'제외'}</span>
          <button type="button" onClick={()=>{setStories(stories.filter((_,n)=>n!==i));setProblem('');}}>기록 삭제</button>
        </div>)}
      </div>
      <div className="fm-line">
        <button type="button" onClick={()=>download('csv')} disabled={!stories.length}>검수 {stories.length}건 수집 로그 CSV 저장</button>
        <button type="button" onClick={()=>download('xlsx')} disabled={!selected}>선정 {selected}건 방송 목록 XLSX 저장</button>
      </div>
      <p>엑셀에는 선정한 보도의 기관, 방송사, 프로그램, 기사 코드와 보도·수집 시각만 담습니다. 자막과 영상은 포함하지 않습니다. 기관별 지정 서식은 별도로 확인하세요.</p>
      <p>발행시각은 방송 시작에 보도 시작 시간을 더한 값입니다. CSV에는 기관, 방송사, 기사 코드, 발행·수집 시각, 매체유형과 선정 여부만 담습니다. 전체 수집 실적을 평가할 때는 빠진 보도와 제외 기록도 대조하세요.</p>
    </>}
  </div>;
}

export function PressBroadcast(){
  const desk=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    const open=()=>{if(location.hash==='#broadcast'&&desk.current)desk.current.open=true;};
    open();
    window.addEventListener('hashchange',open);
    return ()=>window.removeEventListener('hashchange',open);
  },[]);
  const [allowed,setAllowed]=useState(false);
  const [session,setSession]=useState<Session>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [version,setVersion]=useState(0);
  async function search(data:FormData){
    if(!allowed||busy)return;
    setError('');setBusy(true);
    try{
      const file=data.get('captions');
      if(!(file instanceof File)||!file.size||file.size>maxSubtitleBytes||! /\.(srt|vtt)$/iu.test(file.name))
        throw Error('최대 5MB의 UTF-8 SRT 또는 VTT 파일을 선택하세요.');
      const program={agency:value(data,'agency'),source:value(data,'source'),name:value(data,'name'),start:localTime(value(data,'start'))};
      if(!program.agency||!program.source||!program.name||program.start>Date.now())
        throw Error('기관, 방송사, 프로그램, 이미 시작한 방송의 시각을 입력하세요.');
      const cues=parseSubtitles(await file.text());
      const hits=searchSubtitles(cues,value(data,'terms'));
      setSession({program,cues,hits});
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  return <details ref={desk} id="broadcast" className="bc-desk" onToggle={e=>{if(!e.currentTarget.open)e.currentTarget.querySelector('video')?.pause();}}>
    <summary>방송 자막 검토</summary>
    <p>이용 가능한 로컬 녹화 자료를 이 탭에서만 확인합니다. 외부 전송, 실시간 방송 수집, 자동 저장은 없습니다. 새로고침하면 작업이 사라집니다.</p>
    {session?<><Review session={session}/><button type="button" onClick={()=>{
      if(!window.confirm('자막, 영상 연결과 현재 검수 기록을 지울까요?'))return;
      setSession(undefined);setAllowed(false);setVersion(version+1);
    }}>자료 지우고 다시 검색</button></>:<form key={version} onSubmit={e=>{e.preventDefault();void search(new FormData(e.currentTarget));}}>
      <label className="fm-check"><input type="checkbox" checked={allowed} disabled={busy} onChange={e=>setAllowed(e.target.checked)}/>자막과 영상의 이용 권한을 확인했습니다.</label>
      <fieldset disabled={!allowed||busy}>
        <div className="bc-fields">
          <label>기관<input name="agency" required maxLength={150} placeholder="정답 목록의 기관명"/></label>
          <label>방송사<input name="source" required maxLength={150}/></label>
          <label>프로그램<input name="name" required maxLength={120}/></label>
          <label>방송 시작 (KST)<input name="start" type="datetime-local" step="1" required/></label>
          <label>검색어<input name="terms" required placeholder="쉼표로 구분, 최대 20개" maxLength={1300}/></label>
          <label>자막 파일<input type="file" accept=".vtt,.srt" name="captions" required/></label>
        </div>
        <p>방송 시작을 0초로 맞춘 UTF-8 SRT 또는 VTT 파일을 선택하세요. 최대 5MB입니다. 이웃한 자막 3개까지 연결해 검색하고 2.5초 이내의 인접 결과를 최대 30초 구간으로 묶습니다.</p>
        <button type="submit" disabled={!allowed||busy}>{busy?'읽는 중':'자막 검색'}</button>
      </fieldset>
    </form>}
    {error&&<p role="alert" className="fm-warn">{error}</p>}
  </details>;
}
