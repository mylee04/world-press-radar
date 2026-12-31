'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { kst } from '@/lib/foreign-monitor';
import { alertLabels, alertLevels, groupAlerts, notificationText, refreshAlerts,
  type AlertLevel, type AlertState } from '@/lib/press-alerts';
import type { Screened, Watch } from '@/lib/press-match';

type Props = {watch:Watch; local:boolean; demo?:boolean};
type Permission = 'off' | 'requesting' | 'on' | 'blocked' | 'unsupported';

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

export function PressAlerts({watch,local,demo=false}:Props) {
  const [expanded,setExpanded] = useState<AlertLevel | null>(null);
  const [permission,setPermission] = useState<Permission>('off');
  const [snapshot,setSnapshot] = useState<AlertState | null>(null);
  const history = useRef<AlertState | null>(null);
  const notice = useRef<Notification | null>(null);
  const groups = useMemo(()=>{
    const dismissed=new Set(watch.riskSummary?.dismissed);
    return groupAlerts(watch.rows.filter(r=>!dismissed.has(r.article.url)));
  },[watch.rows,watch.riskSummary]);
  const listId = useId();
  const live = !local && !demo;
  const fresh = snapshot?.id === watch.id ? snapshot.fresh : undefined;
  const active = expanded && groups[expanded].length ? expanded : null;

  useEffect(()=>{
    setPermission('off');
    setExpanded(null);
    return ()=>{notice.current?.close();notice.current=null;};
  },[watch.id]);

  useEffect(()=>{
    if (!live) return;
    const {state,added} = refreshAlerts(history.current,watch,groups);
    history.current = state;
    setSnapshot(state);
    if (permission !== 'on' || !added) return;
    try {
      if (Notification.permission !== 'granted') {
        setPermission('blocked');
        return;
      }
      const {title,body} = notificationText(added);
      notice.current?.close();
      notice.current = new Notification(title,{body});
      notice.current.onclick = () => {
        window.focus();
        notice.current?.close();
      };
      notice.current.onerror = () => setPermission('unsupported');
    } catch {
      setPermission('unsupported');
    }
  },[groups,watch,live,permission]);

  async function toggle() {
    if (permission === 'on') {
      notice.current?.close();
      setPermission('off');
      return;
    }
    if (!window.isSecureContext || !('Notification' in window)) {
      setPermission('unsupported');
      return;
    }
    setPermission('requesting');
    try {
      const result = Notification.permission === 'default'
        ? await Notification.requestPermission() : Notification.permission;
      setPermission(result === 'granted' ? 'on' : result === 'denied' ? 'blocked' : 'off');
    } catch {
      setPermission('unsupported');
    }
  }

  return <section className="pa-panel" aria-label="국내 보도 위험 신호">
    <div className="pa-head">
      <strong>위험 신호{alertLevels.every(level=>!groups[level].length)?' 없음':''}</strong>
      <div className="pa-levels">
        {alertLevels.filter(level=>groups[level].length).map(level=><button type="button" key={level} disabled={!groups[level].length}
          data-level={level} aria-expanded={active===level} aria-controls={active===level ? listId : undefined}
          onClick={()=>setExpanded(active===level?null:level)}>
          {alertLabels[level]} <b>{groups[level].length}건</b>
        </button>)}
      </div>
      {live&&<button className="pa-toggle" type="button" aria-pressed={permission==='on'}
        disabled={permission==='requesting'||permission==='unsupported'} onClick={toggle}>
        {permission==='on'?'브라우저 알림 끄기':permission==='requesting'?'권한 확인 중':'브라우저 알림 켜기'}
      </button>}
    </div>
    {(active||!!fresh?.size||permission!=='off')&&<p className="pa-info" role="status">
      {!!fresh?.size&&<strong>최근 선별에서 새로 감지 {fresh.size}건 · </strong>}
      {live && (watch.auto?'약 15분마다 자동 선별. ':'수동 선별 후 갱신. ')}
      {live && '브라우저 알림은 이 탭에서 현재 프로필을 열어 둔 동안만 작동합니다. '}
      논조는 추정치입니다.
      {permission==='blocked' && ' 브라우저의 사이트 설정에서 알림을 허용하세요.'}
      {permission==='unsupported' && ' 이 환경에서는 화면 알림만 지원합니다.'}
    </p>}
    {active&&<ul id={listId} className="pa-evidence" aria-label={alertLabels[active]}>
      {groups[active].map(row=>{
        const {article:a} = row;
        return <li key={a.url}>
          <div>{fresh?.has(a.url)&&<strong>신규　</strong>}{a.source||'매체 미확인'}
            {a.publicationDatetime&&' · '+kst(Date.parse(a.publicationDatetime))+' KST'}</div>
          {demo ? <b>{a.title}</b> : <a href={a.url} target="_blank" rel="noopener noreferrer"><bdi>{a.title}</bdi> ↗</a>}
          <p>{riskDetails(row)}</p>
        </li>;
      })}
    </ul>}
  </section>;
}
