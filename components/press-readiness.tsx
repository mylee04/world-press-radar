'use client';

import { useEffect, useState } from 'react';
import { kst } from '@/lib/foreign-monitor';
import { pressReadiness, statusLabels, type ReadinessInput } from '@/lib/press-readiness';

function time(value:string|null|undefined) {
  const at = Date.parse(value||'');
  return Number.isFinite(at) ? kst(at) : '미확인';
}

export function PressReadiness(props:ReadinessInput & {alertsOnly?:boolean}) {
  const {watch,board,demo,local}=props;
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    if(demo||local) return;
    const timer=window.setInterval(()=>setNow(Date.now()),30_000);
    return ()=>window.clearInterval(timer);
  },[demo,local]);
  const {notices,age,checked,exceptions,summaries,alerts,schedule,scheduled,failed,live}=pressReadiness(props,now);
  const priority=notices[0]?.severity;
  if(props.alertsOnly && priority!=='critical')return null;
  const title=priority==='critical'?'조치 필요':priority==='review'?'확인 필요':'운영 기록';
  const b=board?.selected;
  const feeds=watch.scan?.feeds.length||0;
  const channel=live ? board?.target?.label||'전송 꺼짐' : '연습용';
  const stamp = age===null || age< -1 ? '시각 미확인' : age<1?'방금':age<60?age+'분 전':time(watch.scan?.at)+' KST';
  const scan=watch.error?'조회 실패':watch.running?'선별 중':!watch.scan?'기록 없음':!live?'가상·파일 자료':stamp;
  return <section className="pr-check" data-level={priority} aria-label="수집 및 발행 점검">
    <div className="pr-head">
      <strong>{demo?'예시':local?'파일':'수집·발행'} 점검</strong>
      <span>선별 <b>{scan}</b></span>
      {live && watch.scan && <span>{feeds?'제목 수집 '+checked+'/'+feeds+'곳':watch.input==='kr-news'?'기사 DB':'매체 미확인'}</span>}
      {b && <span>{b.key} · <b>{statusLabels[b.status]}</b></span>}
      {live && board && !board.target && <span>외부 전송 꺼짐</span>}
    </div>
    {notices[0] && <p className="pr-main" role="status">
      <b>{title}</b> {notices[0].text}
    </p>}
    <details className="pr-details">
      <summary>세부 점검 내역{notices.length>1?' · 추가 안내 '+(notices.length-1)+'건':''}</summary>
      {notices.length>1&&<ul>{notices.slice(1).map(n=><li key={n.text} data-level={n.severity}>{n.text}</li>)}</ul>}
      <dl>
        <dt>수집 범위</dt>
        <dd>{watch.scan?<>분석 {watch.scan.input}건 · {live?'최근 성공 조회 시작 '+time(watch.scan.at)+' KST':'현재 자료'}
          {(watch.scan.partial||watch.trimmed)&&' · 일부 자료'}</>:'기록 없음'}
          {live&&watch.auto&&' · 자동 선별은 약 15분 간격이며 30분 이상 경과하면 표시합니다.'}
          {live&&watch.input==='kr-news'&&' DB 조회로 개별 매체의 수집 여부는 알 수 없습니다.'}
          {live&&watch.input==='kr'&&<> <a href="/monitor/sources/" target="_blank" rel="noopener noreferrer">필수 매체 대조 ↗</a></>}
        </dd>
        {exceptions.length>0&&<><dt>매체별 예외</dt>
          <dd><ul className="pr-exceptions">{exceptions.map(({feed,reason})=><li key={feed.source}>
            <b>{feed.source} · {reason}</b>　확인 {time(feed.checkedAt)} · 최근 발행 {time(feed.newestAt)} (KST)
          </li>)}</ul></dd></>}
        {schedule&&live&&<><dt>발행 일정</dt>
          <dd>{scheduled?'자동 준비':'수동 준비'} · 다음 집계 {kst(schedule.preview.prepare)} ({schedule.preview.edition}) · 다음 마감 {kst(schedule.next.due)} ({schedule.next.edition}) KST
            {scheduled&&schedule.missing.length>0&&<p>집계 후 생성 기록 없음 · {schedule.missing.map(i=>i.day+' '+i.edition).join(', ')}</p>}
          </dd></>}
        <dt>검토 신호</dt>
        <dd>전체 프로필 · 담당자 긴급 지정 {alerts.urgent.length}건 · 미검토 주의 표현 {alerts.keyword.length}건 · 미검토 부정 추정 {alerts.negative.length}건</dd>
        {b && summaries && <><dt>선택 회차</dt>
          <dd>웹 요약 {summaries.written}/{summaries.total}건 · 지면 {b.plates?.count??0}건 · {b.publishedAt?'서가 등록 · ':''} {b.reviewer.trim()?'검수자 기록':'검수자 미입력'} · {b.basis.trim()?'제공 근거 기입':'제공 근거 미입력'} · {b.status!=='draft'&&b.approvedAt?'승인 기록 있음':'승인 전'}</dd>
          <dt>AI 요약 초안</dt>
          <dd>{board?.generating&&'생성 중 · '}포함 기사 중 제목 기반 {summaries.title}건 · 입력 본문 기반 {summaries.text}건 · 제안 없음 {summaries.total-summaries.title-summaries.text}건
            {!!summaries.unfilled&&' · 요약란 미작성 '+summaries.unfilled+'건'}
            {summaries.title>0&&<p>제목 기반 초안은 본문을 반영하지 않습니다. 원문에서 수치와 주체를 대조하세요.</p>}
            {summaries.text>0&&<p>입력한 범위만 요약했습니다. 최종 문안과 원문을 대조하세요.</p>}
          </dd></>}
        {board&&<><dt>전송 경로</dt>
          <dd>현재 수신처 · {channel}{b?.target&&' / 선택 회차 · '+b.target.label}
            {failed.length>0&&<p>접수 미확인 · {failed.map(c=>c.key).join(', ')}</p>}
            {b?.status==='sent'&&<p>수신 서버가 접수했습니다. 담당자 열람 여부는 알 수 없습니다.</p>}
          </dd></>}
      </dl>
      <p>화면에 불러온 기록 기준입니다. 계약상 제공 범위와 납품 완료 여부는 별도로 확인하세요.</p>
    </details>
  </section>;
}
