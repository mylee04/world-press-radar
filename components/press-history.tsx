'use client';

import {useState} from 'react';
import type {PressEvent} from '@/lib/press-audit';
import {kst} from '@/lib/foreign-monitor';

const labels:Record<string,string>={
  create:'프로필 등록',criteria:'선별 기준 수정',auto:'자동 선별 변경',run:'수동 선별 요청',
  remove:'프로필 삭제',decision:'기사 판정',screen:'제목 분석',quality:'성능 대조',
  'library.post':'직원 서가 게시','library.unpost':'직원 서가 회수',
  'brief.settings':'발행 일정 변경','brief.create':'초안 생성','brief.save':'초안 저장',
  'brief.approve':'보고서 승인','brief.revise':'승인 해제','brief.queue':'전송 예약',
  'brief.cancel':'예약 취소','brief.correction':'수정 요청','brief.publish':'서가 등록',
  'brief.withdraw':'서가 등록 해제','brief.summarize':'요약 요청','brief.rebuild':'후보 다시 모으기',
  'brief.attach':'편집본 연결','brief.detach':'편집본 분리','analysis.create':'분석 등록',
  'analysis.decide':'분석 판정','analysis.remove':'분석 삭제','analysis.scan':'분석 요청',
  'analysis.track':'정기 집계 시작','analysis.forget':'정기 집계 삭제',
  'risk.review':'위험 검수','risk.saveFilter':'검색 조건 저장','risk.removeFilter':'검색 조건 삭제',
};
const roles={viewer:'조회',editor:'편집',manager:'관리'};
export function PressHistory(){
  const [events,setEvents]=useState<PressEvent[]>([]);
  const [state,setState]=useState('');
  async function load(){
    setState('처리 기록을 불러오고 있습니다.');
    setEvents([]);
    try{
      const res=await fetch('/api/customer/press/?scope=audit',{cache:'no-store'});
      if(!res.ok)throw Error();
      const {events}=await res.json();
      if(!Array.isArray(events))throw Error();
      setEvents(events.slice(-20).reverse());
      setState(events.length?'':'최근 7일 동안 기록된 변경 요청이 없습니다.');
    }catch{setState('처리 기록을 가져올 수 없습니다. 계정 권한과 연결을 확인하세요.');}
  }
  return <details onToggle={e=>{if(e.currentTarget.open)void load();}}>
    <summary>계정 처리 기록</summary>
    <p>이 계정 전체의 최근 변경 요청과 오류 20건입니다. 전송 예약 결과와 실제 접수 시각은 보고서에서 확인하세요.</p>
    {state&&<p role="status">{state}</p>}
    <ul>{events.map(({at,access,operation,status},index)=><li key={index}>
      {kst(at)} · {roles[access]} · {labels[operation]??'기타 요청'} · {status===403?'권한 없음':status===200?'요청 처리':'오류 '+status}
    </li>)}</ul>
  </details>;
}
