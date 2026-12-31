'use client';

import { WorkTitle } from './work-ui';
import { useEffect, useRef, useState } from 'react';
import { sampleClip, sampleReport } from '@/lib/press-example';
import { kst } from '@/lib/foreign-monitor';
import type { BookReport, ClipPage } from '@/lib/press-ebook';
import { useCustomerAccess } from './customer-access-provider';
import { EbookActions } from './press-ebook';
import { PressHandover } from './press-handover';
import type { LibraryBook } from '@/lib/press-handover';
import type { PressAccess } from '@/lib/press-access';
import styles from './press-staff.module.css';

type Book=LibraryBook & {staffAt?:number};
type Listing={books:Book[];access?:PressAccess;staffMode?:'reader'|'manager'};
type Change='post'|'unpost';
type Operation=Change|'read'|'list';
type Document={report:BookReport;clips:ClipPage[]};

async function library<T>(op:Operation,book?:Book):Promise<T>{
  const response=await fetch('/api/customer/press/?scope=kr',{
    method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
    body:JSON.stringify({action:'library',op,id:book?.id,key:book?.key,
      publishedAt:book?.publishedAt,approvedAt:book?.approvedAt,staffAt:book?.staffAt,rights:op==='post'?true:undefined}),
  });
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw Error(data?.message||'서가를 열 수 없습니다. 로그인 상태를 확인하세요.');
  return data;
}

function StaffControls({book,busy,change}:{book:Book;busy:boolean;change:(op:Change)=>void}){
  const [confirmed,setConfirmed]=useState(false);
  const posted=book.staffAt!==undefined;
  return <details className={styles.staff} onToggle={e=>{if(!e.currentTarget.open)setConfirmed(false);}}>
    <summary>{posted?'직원 게시 중 · 회수 관리':'직원 게시 설정'}</summary>
    <label className="fm-check">
      <input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
      {posted?'이 회차의 직원 열람을 중단합니다. 이미 받은 파일은 회수할 수 없습니다.':
        '기관 직원의 열람 권한과 이 승인본의 이용허락 범위를 확인했습니다.'}
    </label>
    <button type="button" disabled={busy||!confirmed} onClick={()=>change(posted?'unpost':'post')}>
      {posted?'직원 서가에서 회수':'직원 서가에 게시'}
    </button>
  </details>;
}

function Catalog(){
  const [listing,setListing]=useState<Listing>();
  const [term,setTerm]=useState('');
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [selected,setSelected]=useState<{book:Book;doc:Document}>();
  const request=useRef(0);
  const books=listing?.books??[];
  const reader=listing?.staffMode==='reader';
  const manager=listing?.access==='manager'&&!reader;
  const staffManager=manager&&listing?.staffMode==='manager';
  async function load(op:Operation='list',book?:Book){
    const pending=++request.current;
    setBusy(true);setError('');setNotice('');setSelected(undefined);
    if(op==='list')setListing(undefined);
    try{
      if(op==='read'&&book){
        const doc=await library<Document>(op,book);
        if(pending===request.current)setSelected({book,doc});
      }else{
        const next=await library<Listing>(op,book);
        if(pending!==request.current)return;
        if(!Array.isArray(next.books))throw Error('등록 목록을 다시 확인하세요.');
        setListing(next);
        if(book)setNotice(book.name+' · '+book.key+(op==='post'?' 승인본을 직원 서가에 게시했습니다.':' 승인본을 직원 서가에서 회수했습니다.'));
      }
    }catch(e){
      if(pending!==request.current)return;
      setListing(undefined);
      setError((e as Error).message+(op==='list'?'':' 새로고침해 현재 서가 상태를 확인하세요.'));
    }
    finally{if(pending===request.current)setBusy(false);}
  }
  useEffect(()=>{void load();return ()=>{request.current++;};},[]);
  const filtered=books.filter(b=>(b.name+' '+b.key).toLowerCase().includes(term.trim().toLowerCase()));
  return <>
    {listing&&<p>{reader?'직원 열람용 서가입니다. 기관 관리자가 공유한 승인본만 열람할 수 있습니다.':
      '현재 계정에서 등록한 승인본을 최대 7일간 열람합니다.'}
      {staffManager?' 직원 서가는 이 서비스 안에서 공유합니다. 기관 내부망 게시와 외부 발송은 별도이며 이미 받은 파일은 회수할 수 없습니다.':
        ' 기관 내부망 게시와 외부 발송은 별도로 확인하세요.'}</p>}
    <div className="fm-tools">
      <label>기관명 또는 발행일<input type="search" value={term} onChange={e=>setTerm(e.target.value)} placeholder="군포시, 2027-01-04"/></label>
      <button disabled={busy} onClick={()=>void load()}>새로고침</button>
    </div>
    {notice&&<p role="status" className={styles.notice}>{notice}</p>}
    {error&&<p role="alert" className="fm-warn">{error}</p>}
    {busy&&<p role="status">서가를 확인하고 있습니다.</p>}
    {!busy&&!error&&!filtered.length&&<p className="pl-empty">{books.length?'일치하는 회차가 없습니다.':reader?'직원에게 공유된 전자책이 없습니다.':
      <>아직 등록된 전자책이 없습니다. <a href="/monitor/match/">기관별 기사 선별</a>에서 보고서를 승인한 뒤 서가에 등록하세요.</>}</p>}
    {manager&&!error&&books.length>0&&<PressHandover books={books}/>}
    <section className="pl-grid" aria-label={reader?'직원 열람용 승인본':'등록된 승인본'}>
      {filtered.map(book=><article key={[book.id,book.key,book.approvedAt,book.publishedAt,book.staffAt].join('|')}>
        <b>{book.key} · {book.revision?'수정 '+book.revision+'차':'초판'}</b>
        <h2>{book.name}</h2>
        <p>웹 {book.articles}건 · 지면 {book.clips}건 {book.partial?' · 일부 자료':''}</p>
        <p className="fm-dim">내부 등록 {kst(book.publishedAt)} KST<br/>마감 {kst(book.due)} · {book.publishedAt<=book.due?'정시 등록':'마감 후 등록'}</p>
        {(reader||staffManager)&&book.staffAt!==undefined&&<p className={styles.published}>직원 게시 {kst(book.staffAt)} KST</p>}
        <div className="fm-tools">
          {selected?.book===book?<EbookActions {...selected.doc} autoOpen onDismiss={()=>setSelected(undefined)}/>:
            <button className="fm-primary" disabled={busy} onClick={()=>void load('read',book)}>전자책 열기</button>}
        </div>
        {staffManager&&<StaffControls book={book} busy={busy} change={op=>void load(op,book)}/>}
      </article>)}
    </section>
  </>;
}

export function PressLibrary(){
  const {isReady,hasToken}=useCustomerAccess();
  const [example,setExample]=useState<ClipPage>();
  return <div className="fm pl">
    <WorkTitle section="전자책 서가">전자책 서가 <small>내부용</small></WorkTitle>
    {!isReady?<p role="status">권한을 확인하고 있습니다.</p>:hasToken?<Catalog/>:
      <p className="pl-empty"><a href="/access/">로그인 후 서가 열기</a></p>}
    {!hasToken&&<div className="pl-empty">
      <div className="fm-line">
        <div><b>조간 전자책 체험</b><p className="fm-dim">가상 도시의 보도 요약 2건과 신문 지면 1건입니다.</p>
          <a href="/monitor/match/?demo=1">기사를 직접 골라 전자책 만들기</a>
        </div>
        {example?<EbookActions report={sampleReport} clips={[example]} autoOpen onDismiss={()=>setExample(undefined)}/>:
          <button className="fm-primary" disabled={!isReady} onClick={()=>setExample(sampleClip())}>예시 전자책 열기</button>}
      </div>
    </div>}
  </div>;
}
