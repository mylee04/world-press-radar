'use client';

import { useEffect, useRef, useState } from 'react';
import {
  broadcastEmbed, broadcastKind, broadcastRefreshSeconds, chungnamStations, defaultStations,
  maxStations, recoveryDelay, restoreStations, stations, type BroadcastSnapshot, type Station,
} from '@/lib/news-broadcasts';
import { withBasePath } from '@/lib/site-paths';
import { Icon } from './work-ui';

type Player = {
  mute:()=>void;
  unMute:()=>void;
  isMuted:()=>boolean;
  getVideoUrl:()=>string;
  pauseVideo:()=>void;
  destroy:()=>void;
};
type YouTube = {Player:new (frame:HTMLIFrameElement, options:{events:{
  onReady:()=>void;
  onError:()=>void;
  onStateChange:(event:{data:number})=>void;
}})=>Player};
type YouTubeWindow = Window & {YT?:YouTube;onYouTubeIframeAPIReady?:()=>void};
const states = {
  loading:'연결 중', ready:'재생 대기', playing:'재생 중', paused:'일시정지', buffering:'버퍼링 중',
  ended:'재생 종료', timeout:'재연결 대기', unavailable:'연결 불가',
};
type Status = keyof typeof states;
const storageKey = 'wpr-broadcast-channels-v1';
let api:Promise<YouTube>|undefined;

// Load only on the broadcast page. Sharing this promise avoids one script per channel.
function loadPlayer() {
  const context = window as YouTubeWindow;
  if (context.YT?.Player) return Promise.resolve(context.YT);
  if (api) return api;
  api = new Promise<YouTube>((resolve,reject)=>{
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    const previous = context.onYouTubeIframeAPIReady;
    const fail = ()=>{
      clearTimeout(timer);
      script.remove();
      context.onYouTubeIframeAPIReady = previous;
      api = undefined;
      reject(new Error('YouTube 연결 실패'));
    };
    const timer = window.setTimeout(fail,16000);
    script.onerror = fail;
    context.onYouTubeIframeAPIReady = ()=>{
      clearTimeout(timer);
      context.onYouTubeIframeAPIReady = previous;
      if (context.YT?.Player) resolve(context.YT);
      else fail();
      previous?.();
    };
    document.head.append(script);
  });
  return api;
}

function Sound({on}:{on:boolean}) {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 9h4l5-4v14l-5-4H3z"/>
    <path d={on?'M16 8q4 4 0 8m3-11q7 7 0 14':'m16 9 6 6m0-6-6 6'}/>
  </svg>;
}

function Channel({station,players,audible,onSound,snapshot}:{
  station:Station;
  players:Map<string,Player>;
  audible:boolean;
  onSound:(key:string)=>void;
  snapshot?:BroadcastSnapshot;
}) {
  const [status,setStatus]=useState<Status>('loading');
  const [attempt,retry]=useState(0);
  const [videoUrl,setVideoUrl]=useState('');
  const kind=broadcastKind(station,videoUrl,snapshot);
  const retries=useRef(0);
  const slot=useRef<HTMLDivElement>(null);
  const link='https://www.youtube.com/channel/'+station.id+'/live';
  useEffect(()=>{
    const host=slot.current;
    if (!host) return;
    let disposed=false;
    let player:Player|undefined;
    let recovery:number|undefined;
    let reasonPending:Status|undefined;
    function release() {
      if (disposed) return;
      disposed=true;
      clearTimeout(timer);
      clearTimeout(recovery);
      players.delete(station.key);
      player?.destroy();
      player=undefined;
      host?.replaceChildren();
    }
    function fail() {
      if (disposed) return;
      setVideoUrl('');
      setStatus('unavailable');
      release();
    }
    function recover(reason:'buffering'|'ended'|'timeout') {
      if (disposed || reasonPending===reason) return;
      clearTimeout(recovery);
      reasonPending=reason;
      setStatus(reason);
      setVideoUrl('');
      const delay=recoveryDelay(reason,retries.current);
      recovery=window.setTimeout(()=>{
        if (disposed) return;
        if (delay===null || document.hidden) return fail();
        retries.current++;
        release();
        retry(n=>n+1);
      },delay ?? (reason==='buffering'?25000:5000));
    }
    const timer=window.setTimeout(()=>recover('timeout'),23000);
    setVideoUrl('');
    setStatus('loading');
    loadPlayer().then(YT=>{
      if (disposed) return;
      const frame=document.createElement('iframe');
      frame.title=station.name+' YouTube 방송';
      frame.allow='encrypted-media; fullscreen; picture-in-picture';
      frame.referrerPolicy='strict-origin-when-cross-origin';
      frame.allowFullscreen=true;
      frame.src=broadcastEmbed(station,location.origin);
      host.replaceChildren(frame);
      player=new YT.Player(frame,{events:{
        onReady:()=>{
          if (disposed || !player) return;
          clearTimeout(timer);
          clearTimeout(recovery);
          reasonPending=undefined;
          player.mute();
          players.set(station.key,player);
          setVideoUrl(player.getVideoUrl());
          setStatus('ready');
        },
        onError:fail,
        onStateChange:({data})=>{
          if (disposed) return;
          if (data===0) return recover('ended');
          if (data===3) return recover('buffering');
          if (data!==1 && data!==2 && data!==5) return;
          clearTimeout(recovery);
          reasonPending=undefined;
          setVideoUrl(player?.getVideoUrl() || '');
          if (data===1) {
            if (document.hidden) player?.pauseVideo();
            else setStatus('playing');
          } else if (data===2) setStatus('paused');
          else setStatus('ready');
        },
      }});
    }).catch(fail);
    return release;
  },[station,attempt,players]);
  return <article className="bw-channel" data-audible={audible} aria-label={station.name}>
    <header>
      <h2>{station.name}</h2>
      <span className="bw-status" data-status={status}>{kind && <b>{kind} · </b>}{states[status]}</span>
      <div className="bw-controls">
        {status!=='unavailable'&&<button type="button" disabled={status==='loading'||status==='timeout'} aria-pressed={audible}
          aria-label={station.name+' 소리'} onClick={()=>onSound(audible?'':station.key)}>
          <Sound on={audible}/>{audible?'소리 끄기':'소리 켜기'}
        </button>}
        <a href={link} target="_blank" rel="noopener" aria-label={station.name+' 공식 생방송 새 창에서 열기'}>생방송 ↗</a>
      </div>
    </header>
    <div className="bw-video" ref={slot} hidden={status==='unavailable'}/>
    {status==='unavailable'&&<div className="bw-video bw-fallback">
      <strong>여기서 방송을 열 수 없습니다.</strong>
      <p>방송 편성, 지역 또는 네트워크 설정에 따라 재생이 제한될 수 있습니다.</p>
      <div><a href={'https://www.youtube.com/channel/'+station.id} target="_blank" rel="noopener">공식 YouTube 열기 ↗</a>
        <button type="button" onClick={()=>{retries.current=0;retry(n=>n+1);}}>다시 연결</button></div>
    </div>}
  </article>;
}

export function BroadcastWall() {
  const [selected,setSelected]=useState<Station[]>([]);
  const [snapshot,setSnapshot]=useState<BroadcastSnapshot>();
  const [sound,setSound]=useState('');
  const [full,setFull]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const [notice,setNotice]=useState('');
  const wall=useRef<HTMLElement>(null);
  const [players]=useState(()=>new Map<string,Player>());
  const restoring=selected.length===0;
  const maxed=selected.length>=maxStations;
  useEffect(()=>{
    let timer:number|undefined;
    let pending:AbortController|undefined;
    let disabled=false;
    async function refresh() {
      clearTimeout(timer);
      pending?.abort();
      if (disabled) return;
      setSnapshot(previous=>previous && Date.now()-previous.checkedAt < broadcastRefreshSeconds*1000 ? previous : undefined);
      if (document.hidden) return;
      const request=new AbortController();
      pending=request;
      let next=30000;
      try {
        const response=await fetch(withBasePath('/monitor/live/status/')!,{
          signal:AbortSignal.any([request.signal,AbortSignal.timeout(12000)]),
        });
        if (request.signal.aborted) return;
        if (response.status===204) {
          setSnapshot(undefined);
          disabled=true;
          return;
        }
        if (!response.ok) throw Error();
        const current:BroadcastSnapshot=await response.json();
        if (request.signal.aborted) return;
        if (!Array.isArray(current?.items) || !Number.isFinite(current.checkedAt)) throw Error();
        setSnapshot(Date.now()-current.checkedAt < broadcastRefreshSeconds*1000 ? current : undefined);
        next=Math.min(broadcastRefreshSeconds*1000,Math.max(15000,current.checkedAt+broadcastRefreshSeconds*1000-Date.now()));
      } catch { if (!request.signal.aborted) setSnapshot(undefined); }
      if (!request.signal.aborted) timer=window.setTimeout(refresh,next);
    }
    void refresh();
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      document.removeEventListener('visibilitychange',refresh);
      clearTimeout(timer);
      pending?.abort();
    };
  },[]);
  function change(next:Station[]) {
    setSelected(next);
    if (!next.some(s=>s.key===sound)) setSound('');
    try {localStorage.setItem(storageKey,JSON.stringify(next.map(s=>s.key)));setNotice('');}
    catch {setNotice('이 브라우저에서는 채널 구성을 저장할 수 없습니다.');}
  }
  function choose(key:string) {
    for (const [id,player] of players) {
      if (id!==key) player.mute();
    }
    if (key) players.get(key)?.unMute();
    setSound(key);
  }
  useEffect(()=>{
    try {setSelected(restoreStations(JSON.parse(localStorage.getItem(storageKey)||'null')));}
    catch {setSelected(defaultStations);}
    const escape=(event:KeyboardEvent)=>{
      if (event.key==='Escape') setExpanded(false);
    };
    document.addEventListener('keydown',escape);
    const resize=()=>setFull(document.fullscreenElement===wall.current);
    function pause() {
      if (document.hidden) for (const player of players.values()) player.pauseVideo();
    }
    document.addEventListener('fullscreenchange',resize);
    document.addEventListener('visibilitychange',pause);
    return ()=>{
      document.removeEventListener('fullscreenchange',resize);
      document.removeEventListener('keydown',escape);
      document.removeEventListener('visibilitychange',pause);
    };
  },[players]);
  useEffect(()=>{
    // YouTube's own volume controls remain usable. Keep only the newly audible station unmuted.
    const timer=window.setInterval(()=>{
      if (document.hidden) return;
      const audible=[...players].filter(([,player])=>!player.isMuted()).map(([key])=>key);
      const next=audible.find(key=>key!==sound) || audible[0] || '';
      if (next!==sound) choose(next);
    },750);
    return ()=>clearInterval(timer);
  },[players,sound]);
  async function toggleScreen() {
    if (expanded) {setExpanded(false);return;}
    if (full) {
      await document.exitFullscreen().catch(()=>setNotice('Esc 키를 눌러 전체 화면에서 나가세요.'));
      return;
    }
    // Some embedded browsers advertise fullscreen but reject the request.
    if (!document.fullscreenEnabled) {setExpanded(true);return;}
    try {await wall.current?.requestFullscreen();}
    catch {setExpanded(true);}
  }
  return <section className="bw" data-expanded={expanded} ref={wall} aria-label="국내 방송 모니터">
    <div className="bw-head">
      <h1><svg width="27" height="27" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.8" aria-hidden="true">
        <rect x="2" y="4" width="20" height="14" rx="2"/><path d="M7 21h10M10 8l5 3-5 3z"/></svg>국내 방송 모니터</h1>
      <div className="bw-actions">
        <button type="button" disabled={restoring} onClick={()=>change(defaultStations)}>기본 4개</button>
        <button type="button" disabled={restoring} onClick={()=>change(chungnamStations)}>충남도 5개</button>
        <button type="button" disabled={restoring} onClick={()=>choose('')}><Sound on={false}/>전체 음소거</button>
        <button type="button" disabled={restoring} onClick={toggleScreen}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg>
          {full||expanded?'화면 복귀':'전체 화면'}
        </button>
      </div>
    </div>
    <div className="bw-selector" role="group" aria-label="방송사 복수 선택">
      {stations.map(s=>{
        const active=selected.includes(s);
        return <button type="button" key={s.key} aria-pressed={active} disabled={restoring || (active ? selected.length===1 : maxed)}
          onClick={()=>change(active?selected.filter(v=>v!==s):[...selected,s])}>
          {active&&<Icon name="check" size={15}/>}{s.name}
        </button>;
      })}
    </div>
    <div className="bw-help">
      <span>채널 <b>{selected.length} / {maxStations}</b>{restoring?' · 채널 구성을 불러오고 있습니다.':maxed?' · 다른 채널을 고르려면 하나를 해제하세요.':' · 각 영상에서 재생을 눌러 주세요.'}</span>
      <span>{snapshot?.items.length
        ? '방송사 옆의 생방송 표시는 최근 5분 이내 YouTube 확인 결과입니다.'
        : '실시간 여부 미확인 · 다시보기가 포함될 수 있습니다.'}</span>
    </div>
    {notice&&<p role="status">{notice}</p>}
    <div className="bw-grid" data-count={selected.length}>
      {selected.map(station=><Channel key={station.key} station={station} players={players} snapshot={snapshot}
        audible={sound===station.key} onSound={choose}/>)}
    </div>
  </section>;
}
