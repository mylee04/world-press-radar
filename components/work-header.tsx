'use client';

import { Icon, Wordmark } from './work-ui';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCustomerAccess } from './customer-access-provider';

const primary=[
  ['/monitor/match/','국내 기사'],
  ['/monitor/match/?scope=world','해외 기사'],
  ['/monitor/live/','방송','국내 '],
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
  // The access check can finish before the streamed header hydrates.
  const [mounted,setMounted]=useState(false);
  const menu=useRef<HTMLDetailsElement>(null);
  const current=(href:string)=>href===(path+((path==='/monitor/'||path==='/monitor/match/')&&world?'?scope=world':''));
  function selectTool(event:MouseEvent<HTMLAnchorElement>){
    if(menu.current)menu.current.open=false;
    if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    const {pathname,search,hash}=event.currentTarget;
    if(!hash||pathname!==location.pathname||search!==location.search)return;
    // Selecting the current fragment again does not trigger a hashchange event.
    const panel=document.getElementById(hash.slice(1));
    if(panel instanceof HTMLDetailsElement)panel.open=true;
  }
  useEffect(()=>{
    setMounted(true);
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
      <Wordmark/>
      <nav aria-label="주요 업무" className="work-sections">
        {primary.map(([href,label,prefix])=><a key={href} href={href} aria-current={current(href)?'page':undefined}>{prefix&&<span className="wide-label">{prefix}</span>}{label}</a>)}
        <details ref={menu} className="work-tools" data-current={tools.some(([href])=>current(href))}>
          <summary aria-label="업무 도구"><span className="wide-label">업무 </span>도구<Icon name="down" size={17}/></summary>
          <div>{tools.map(([href,label])=><a key={href} href={href} onClick={selectTool}>{label}</a>)}</div>
        </details>
      </nav>
      <div className="work-account">
        <a href="/contact/"><Icon name="contact" size={18}/>도입 문의</a>
        <a href="/access/"><Icon name="person" size={18}/>{mounted&&hasToken?'내 계정':'로그인'}</a>
      </div>
    </div>
  </header>;
}
