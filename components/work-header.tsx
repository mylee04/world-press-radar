'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCustomerAccess } from './customer-access-provider';

const primary=[
  ['/monitor/match/','국내 기사'],
  ['/monitor/match/?scope=world','해외 기사'],
  ['/monitor/analysis/','분석','정책·홍보 '],
  ['/monitor/library/','서가','전자책 '],
];
const tools=[
  ['/monitor/','국내 기사 검수실'],
  ['/monitor/?scope=world','외신 검수실'],
  ['/monitor/risk/','위험 보도 검수'],
  ['/monitor/quality/#clipping','지면 스크랩'],
  ['/monitor/quality/#broadcast','방송 자막 검토'],
  ['/monitor/sources/','매체 대조'],
  ['/monitor/quality/','납품 검증'],
];

export function WorkHeader(){
  const path=usePathname().replace(/\/?$/,'/');
  const world=useSearchParams().get('scope')==='world';
  const {hasToken}=useCustomerAccess();
  const menu=useRef<HTMLDetailsElement>(null);
  const current=(href:string)=>href===(path+((path==='/monitor/'||path==='/monitor/match/')&&world?'?scope=world':''));
  useEffect(()=>{
    const close=(event:Event)=>{
      if(menu.current&&!menu.current.contains(event.target as Node))menu.current.open=false;
    };
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&menu.current?.open){
        menu.current.open=false;
        menu.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown',close);
    document.addEventListener('focusin',close);
    document.addEventListener('keydown',escape);
    return ()=>{
      document.removeEventListener('pointerdown',close);
      document.removeEventListener('focusin',close);
      document.removeEventListener('keydown',escape);
    };
  },[]);
  return <header className="site-header">
    <div className="work-nav">
      <a className="work-brand" href="/monitor/match/" aria-label="World Press Radar 국내 기사">
        <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="9" fill="#133749"/>
          <circle cx="16" cy="16" r="10.4" stroke="#85d9ca" fill="none" strokeWidth="1.4"/>
          <circle cx="16" cy="16" r="5.6" stroke="#85d9ca" fill="none" strokeWidth="1.4"/>
          <path d="M16 16 25 7" stroke="white" strokeWidth="2.1" strokeLinecap="round"/>
          <circle cx="16" cy="16" r="2.1" fill="white"/>
        </svg>
        World Press Radar
      </a>
      <nav aria-label="주요 업무" className="work-sections">
        {primary.map(([href,label,prefix])=><a key={href} href={href} aria-current={current(href)?'page':undefined}>{prefix&&<span className="wide-label">{prefix}</span>}{label}</a>)}
        <details ref={menu} className="work-tools" data-current={tools.some(([href])=>current(href))}>
          <summary aria-label="업무 도구"><span className="wide-label">업무 </span>도구<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg></summary>
          <div>{tools.map(([href,label])=><a key={href} href={href} onClick={()=>{if(menu.current)menu.current.open=false;}}>{label}</a>)}</div>
        </details>
      </nav>
      <div className="work-account">
        <a href="/contact/">도입 문의</a>
        <a href="/access/">{hasToken?'내 계정':'로그인'}</a>
      </div>
    </div>
  </header>;
}
