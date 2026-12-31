'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { kst } from '@/lib/foreign-monitor';
import { acknowledgeAlert, alertKey, pendingAlerts, alertLabels, alertLevels, groupAlerts, notificationText, refreshAlerts,
  type AlertLevel, type AlertState } from '@/lib/press-alerts';
import type { Screened, Watch } from '@/lib/press-match';

type Props = {watch:Watch; local:boolean; demo?:boolean; paused?:boolean};
type Permission = 'off' | 'requesting' | 'on' | 'otherTab' | 'blocked' | 'unsupported';

function riskDetails(row: Screened) {
  const { match, decisions } = row;
  const last = decisions.at(-1);
  const reasons = [];
  if (last?.choice === 'priority') reasons.push(last.reason ? '담당자 지정 · ' + last.reason : '담당자가 긴급으로 지정');
  if (match.urgent) reasons.push('주의 표현 · ' + match.urgent);
  if (match.tone === '부정 가능성') reasons.push('논조 추정 · 부정 가능성');
  if (match.hit) reasons.push('검색어 · ' + match.hit);
  if (match.context) reasons.push('지역·정책 · ' + match.context);
  return reasons.join(' / ');
}

export function PressAlerts({watch,local,demo=false,paused=false}:Props) {
  const [expanded,setExpanded] = useState<AlertLevel | 'pending' | null>(null);
  const [permission,setPermission] = useState<Permission>('off');
  const [tested,setTested] = useState(false);
  const [snapshot,setSnapshot] = useState<AlertState | null>(null);
  const history = useRef<AlertState | null>(null);
  const notice = useRef<Notification | null>(null);
  const generation = useRef(0);
  const release = useRef<(()=>void) | null>(null);
  const panel = useRef<HTMLElement>(null);
  const groups = useMemo(()=>{
    const dismissed=new Set(watch.riskSummary?.dismissed);
    return groupAlerts(watch.rows.filter(r=>!dismissed.has(r.article.url)));
  },[watch.rows,watch.riskSummary]);
  const listId = useId();
  const live = !local && !demo;
  const current = snapshot?.id===watch.id ? snapshot : null;
  const pending = useMemo(()=>pendingAlerts(groups,current),[groups,current]);
  const fresh = current?.fresh;
  const lists = {...groups,pending};
  const labels = {...alertLabels,pending:'미확인 알림'};
  const active = expanded && lists[expanded].length ? expanded : null;

  const close = useCallback(()=>{
    const n=notice.current;
    notice.current=null;
    n?.close();
  },[]);
  const stop = useCallback((next:Permission)=>{
    generation.current++;
    release.current?.();
    release.current=null;
    close();
    setPermission(next);
    setTested(false);
  },[close]);

  useEffect(()=>{
    const reset=()=>stop('off');
    window.addEventListener('pagehide',reset);
    return ()=>{
      generation.current++;
      release.current?.();
      release.current=null;
      close();
      window.removeEventListener('pagehide',reset);
    };
  },[close,stop]);

  const show = useCallback((count:number)=>{
    try {
      if (Notification.permission!=='granted') {
        stop('blocked');
        return;
      }
      const {title,body}=count ? notificationText(count) :
        {title:'World Press Radar',body:'시험 알림입니다. 실제 기사나 기관 정보는 표시하지 않습니다.'};
      close();
      const n = new Notification(title,{body});
      notice.current=n;
      n.onclick=()=>{
        if(n!==notice.current)return;
        window.focus();
        if(count) setExpanded('pending');
        panel.current?.focus();
        close();
      };
      n.onerror=()=>{if(n===notice.current)stop('unsupported');};
      setTested(!count);
    } catch {
      stop('unsupported');
    }
  },[close,stop]);

  useEffect(()=>{
    if (!live || paused) {close();return;}
    const {state,added} = refreshAlerts(history.current,watch,groups);
    history.current = state;
    setSnapshot(state);
    if (permission === 'on' && added) show(added);
    if (!state?.pending.size && !tested) close();
  },[groups,watch,live,paused,permission,show,tested,close]);

  useEffect(()=>{
    if(permission!=='on')return;
    const check=()=>{if(Notification.permission!=='granted')stop('blocked');};
    check();
    document.addEventListener('visibilitychange',check);
    return ()=>document.removeEventListener('visibilitychange',check);
  },[permission,stop]);

  async function toggle() {
    if (permission === 'on') return stop('off');
    if (!window.isSecureContext || !('Notification' in window)) return stop('unsupported');
    const token=++generation.current;
    setPermission('requesting');
    try {
      const result=Notification.permission==='default'
        ? await Notification.requestPermission() : Notification.permission;
      if(token!==generation.current)return;
      if(result!=='granted')return stop(result==='denied'?'blocked':'off');
      // Keep one opted-in notifier per profile where the browser supports Web Locks.
      // Nothing is written to storage or relayed between tabs.
      if(!navigator.locks)return setPermission('on');
      await navigator.locks.request('wpr-alerts-'+watch.id,{ifAvailable:true},lock=>{
        if(token!==generation.current)return;
        if(!lock)return stop('otherTab');
        setPermission('on');
        return new Promise<void>(resolve=>{release.current=resolve;});
      });
    } catch {
      if(token===generation.current)stop('unsupported');
    }
  }

  function acknowledge(row:Screened) {
    if(!history.current)return;
    const next=acknowledgeAlert(history.current,row);
    history.current=next;
    setSnapshot(next);
    if(!next.pending.size){close();panel.current?.focus();}
  }

  return <section className="pa-panel" ref={panel} tabIndex={-1} aria-label="국내 보도 위험 신호">
    <div className="pa-head">
      <strong>위험 신호{alertLevels.every(level=>!groups[level].length)?' 없음':''}</strong>
      <div className="pa-levels">
        {(['pending',...alertLevels] as const).filter(level=>lists[level].length).map(level=><button type="button" key={level}
          data-level={level} aria-expanded={active===level} aria-controls={active===level ? listId : undefined}
          onClick={()=>setExpanded(active===level?null:level)}>
          {labels[level]} <b>{lists[level].length}건</b>
        </button>)}
      </div>
      {live&&<button className="pa-toggle" type="button" aria-pressed={permission==='on'}
        disabled={permission==='requesting'||permission==='unsupported'||(paused&&permission!=='on')} onClick={toggle}>
        {permission==='on'?'브라우저 알림 끄기':permission==='requesting'?'권한 확인 중':'브라우저 알림 켜기'}
      </button>}
      {permission==='on'&&<button type="button" disabled={paused} onClick={()=>show(0)}>알림 테스트</button>}
    </div>
    {(active||!!pending.length||permission!=='off')&&<p className="pa-info" role="status">
      {!!fresh?.size&&<strong>최근 선별에서 새로 감지 {fresh.size}건 · </strong>}
      {live && (paused?'조회가 중단됐습니다. 다시 시도하세요. ':watch.auto?'약 15분마다 자동 선별. ':'수동 선별 후 갱신. ')}
      {live && '알림을 켜면 브라우저에 새 위험 건수만 표시합니다. 이 탭을 닫거나 새로고침하거나 프로필을 바꾸면 알림과 확인 기록이 초기화됩니다. '}
      {!!pending.length && '이 탭에서 알림을 확인해도 검수 결과는 바뀌지 않습니다. '}
      논조는 추정치입니다.
      {tested && ' 시험 알림을 요청했습니다. 표시되지 않으면 기기의 알림 설정을 확인하세요.'}
      {permission==='blocked' && ' 브라우저의 사이트 설정에서 알림을 허용하세요.'}
      {permission==='otherTab' && ' 다른 탭에서 이 프로필의 알림을 사용 중입니다. 해당 탭에서 끈 후 다시 시도하세요.'}
      {permission==='unsupported' && ' 이 환경에서는 화면 알림만 지원합니다.'}
    </p>}
    {active&&<ul id={listId} className="pa-evidence" aria-label={labels[active]}>
      {lists[active].map(row=>{
        const {article:a} = row;
        const since=current?.pending.get(alertKey(row));
        return <li key={a.url}>
          <div>{fresh?.has(a.url)&&<strong>신규　</strong>}{a.source||'매체 미확인'}
            {a.publicationDatetime&&' · '+kst(Date.parse(a.publicationDatetime))+' KST'}</div>
          {demo ? <b>{a.title}</b> : <a href={a.url} target="_blank" rel="noopener noreferrer"><bdi>{a.title}</bdi> ↗</a>}
          <p>{riskDetails(row)}</p>
          {since!==undefined&&<div>감지 {kst(since)} KST　<button type="button"
            aria-label={'이 탭에서 알림 확인 · '+a.title} onClick={()=>acknowledge(row)}>이 탭에서 알림 확인</button></div>}
        </li>;
      })}
    </ul>}
  </section>;
}
