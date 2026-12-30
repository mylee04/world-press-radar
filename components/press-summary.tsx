'use client';

import { useState } from 'react';
import type { Suggestion } from '@/lib/press-briefing';

type Props={
  suggestion?:Suggestion; available?:boolean; running?:boolean; current:string;
  apply:(summary:string)=>void; generate:(text:string)=>Promise<boolean>;
};

export function PressSummary({suggestion,available,running,current,apply,generate}:Props){
  const [text,setText]=useState('');
  const [permission,setPermission]=useState(false);
  return <>
    {suggestion?.summary?<div className="ps-suggestion">
      <div className="fm-line">
        <b>{suggestion.source==='text'?'입력 내용 기반 AI 요약':'제목 기반 AI 초안'}</b>
        <small>{suggestion.model}</small>
        <button disabled={current.trim()===suggestion.summary} onClick={()=>{
          if(!current.trim()||window.confirm('현재 검수 요약을 AI 초안으로 바꿀까요?'))apply(suggestion.summary);
        }}>{current.trim()===suggestion.summary?'반영됨':'요약에 반영'}</button>
      </div>
      <p>{suggestion.summary}</p>
    </div>:suggestion&&<p className="pb-warn">AI 초안을 만들지 못했습니다. 원문을 확인하고 직접 요약하세요.</p>}
    {available&&<details className="ps-input">
      <summary>기사 내용으로 다시 요약</summary>
      <p>제목과 입력한 내용을 자체 서버의 온디바이스 모델로 처리합니다. 입력 본문은 저장하지 않고 요약 결과만 초안에 남습니다.</p>
      <label>요약할 내용 (30~3,000자)<textarea rows={4} maxLength={3000} value={text}
        onChange={e=>{setText(e.target.value);setPermission(false);}}/></label>
      <label className="fm-check"><input type="checkbox" checked={permission} onChange={e=>setPermission(e.target.checked)}/>이 내용의 입력 및 AI 처리 권한을 확인했습니다.</label>
      <button disabled={running||!permission||text.trim().length<30} onClick={async()=>{
        if(await generate(text)){setText('');setPermission(false);}
      }}>입력 내용 요약</button>
    </details>}
  </>;
}
