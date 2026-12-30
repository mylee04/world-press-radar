'use client';

import { useEffect, useState } from 'react';
import { sampleClip, sampleReport } from '@/lib/press-example';
import { kst } from '@/lib/foreign-monitor';
import type { BookReport, ClipPage } from '@/lib/press-ebook';
import { useCustomerAccess } from './customer-access-provider';
import { EbookActions } from './press-ebook';

type Book={id:string;name:string;key:string;due:number;publishedAt:number;approvedAt:number;
  revision:number;partial:boolean;articles:number;clips:number};
type Document={report:BookReport;clips:ClipPage[]};

async function library<T>(book?:Book):Promise<T>{
  const response=await fetch('/api/customer/press/?scope=kr',{
    method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
    body:JSON.stringify({action:'library',op:book?'read':'list',id:book?.id,key:book?.key,
      publishedAt:book?.publishedAt,approvedAt:book?.approvedAt}),
  });
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw Error(data?.message||'서가를 열 수 없습니다. 로그인 상태를 확인하세요.');
  return data;
}

function Catalog(){
  const [books,setBooks]=useState<Book[]>([]);
  const [term,setTerm]=useState('');
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [selected,setSelected]=useState<{book:Book;doc:Document}>();
  async function load(book?:Book){
    setBusy(true);setError('');setSelected(undefined);
    try{
      if(book)setSelected({book,doc:await library<Document>(book)});
      else setBooks((await library<{books:Book[]}>()).books);
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  useEffect(()=>{void load();},[]);
  const filtered=books.filter(b=>(b.name+' '+b.key).toLowerCase().includes(term.trim().toLowerCase()));
  return <>
    <div className="fm-tools">
      <label>기관명 또는 발행일<input type="search" value={term} onChange={e=>setTerm(e.target.value)} placeholder="군포시, 2027-01-04"/></label>
      <button disabled={busy} onClick={()=>void load()}>새로고침</button>
    </div>
    {error&&<p role="alert" className="fm-warn">{error}</p>}
    {busy&&<p role="status">서가를 확인하고 있습니다.</p>}
    {!busy&&!error&&!filtered.length&&<p className="pl-empty">{books.length?'일치하는 회차가 없습니다.':
      <>아직 등록된 전자책이 없습니다. <a href="/monitor/match/">기관별 기사 선별</a>에서 보고서를 승인한 뒤 서가에 등록하세요.</>}</p>}
    <section className="pl-grid" aria-label="등록된 승인본">
      {filtered.map(book=><article key={book.id+book.key}>
        <b>{book.key} · {book.revision?'수정 '+book.revision+'차':'초판'}</b>
        <h2>{book.name}</h2>
        <p>웹 {book.articles}건 · 지면 {book.clips}건 {book.partial?' · 일부 자료':''}</p>
        <p className="fm-dim">내부 등록 {kst(book.publishedAt)} KST<br/>마감 {kst(book.due)} · {book.publishedAt<=book.due?'정시 등록':'마감 후 등록'}</p>
        <div className="fm-tools">
          {selected?.book===book?<EbookActions {...selected.doc} autoOpen onDismiss={()=>setSelected(undefined)}/>:
            <button className="fm-primary" disabled={busy} onClick={()=>void load(book)}>전자책 열기</button>}
        </div>
      </article>)}
    </section>
  </>;
}

export function PressLibrary(){
  const {isReady,hasToken}=useCustomerAccess();
  const [example,setExample]=useState<ClipPage>();
  return <div className="fm pl">
    <div className="fm-head">
      <div><div className="fm-eyebrow">World Press Radar　/　Library</div><h1>전자책 서가 <small>내부용</small></h1></div>
      <a href="/monitor/match/">기관별 기사 선별</a>
    </div>
    <p>현재 계정에서 등록한 승인본을 최대 7일간 열람합니다. 기관 전산망 등록과 외부 발송은 별도로 확인하세요.</p>
    {!isReady?<p role="status">권한을 확인하고 있습니다.</p>:hasToken?<Catalog/>:
      <p className="pl-empty"><a href="/access/">로그인 후 서가 열기</a></p>}
    <div className="pl-empty">
      <div className="fm-line">
        <div><b>조간 전자책 체험</b><p className="fm-dim">가상 도시의 보도 요약 2건과 신문 지면 1건입니다.</p></div>
        {example?<EbookActions report={sampleReport} clips={[example]} autoOpen onDismiss={()=>setExample(undefined)}/>:
          <button className="fm-primary" disabled={!isReady} onClick={()=>setExample(sampleClip())}>예시 전자책 열기</button>}
      </div>
    </div>
  </div>;
}
