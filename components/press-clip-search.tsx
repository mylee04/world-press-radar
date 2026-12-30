'use client';

import { useEffect, useRef, useState } from 'react';
import { searchKey } from '@/lib/press-clipping';
import styles from './press-clipping.module.css';

type SearchProps={
  pages:number;
  read:(page:number,signal:AbortSignal)=>Promise<string>;
  move:(page:number)=>void;
  page:number;
  loading:boolean;
};

// Scan one permitted page at a time. Retain page numbers only, never the article text.
export function PdfSearch({pages,read,move,page,loading}:SearchProps){
  const [query,setQuery]=useState('');
  const [matches,setMatches]=useState<number[]>([]);
  const [progress,setProgress]=useState(0);
  const [status,setStatus]=useState('');
  const running=useRef<AbortController|null>(null);
  useEffect(()=>()=>running.current?.abort(),[]);

  async function search(){
    const key=searchKey(query);
    if(!key||running.current)return;
    const controller=new AbortController();
    running.current=controller;
    const hits:number[]=[];
    let unreadable=0;
    setMatches([]);setStatus('');
    for(let n=1;n<=pages;n++){
      setProgress(n);
      try{
        const value=await read(n,controller.signal);
        if(!value)unreadable++;
        else if(value.includes(key))hits.push(n);
      }catch{unreadable++;}
      if(controller.signal.aborted)return;
    }
    setMatches(hits);
    setStatus('일치 '+hits.length+'면 · 검색 완료 '+(pages-unreadable)+'/'+pages+'면'+
      (unreadable?' · 문자 정보가 없거나 읽을 수 없는 '+unreadable+'면은 직접 확인하세요.':''));
    running.current=null;
    setProgress(0);
  }

  function cancel(){
    running.current?.abort();
    running.current=null;
    setProgress(0);setStatus('검색을 중지했습니다.');
  }

  return <div className={styles.search}>
    <form className="fm-line" onSubmit={e=>{e.preventDefault();void search();}}>
      <input aria-label="현재 PDF 검색어" type="search" autoComplete="off" maxLength={100} disabled={!!progress}
        value={query} placeholder="현재 PDF에서 기관명·사업명 찾기"
        onChange={e=>{setQuery(e.target.value);setMatches([]);setStatus('');}}/>
      <button type="submit" disabled={!!progress||loading||!searchKey(query)}>전체 면 검색</button>
      {progress>0&&<button type="button" onClick={cancel}>검색 중지</button>}
    </form>
    <span role="status">{progress?'검색 중 '+progress+' / '+pages+'면':status||'문자가 들어 있는 PDF만 검색됩니다. 스캔 이미지는 직접 확인하세요.'}</span>
    {matches.length>0&&<div className="fm-line">{matches.map(n=>
      <button type="button" key={n} aria-pressed={page===n} onClick={()=>move(n)} disabled={loading}>{n}면</button>
    )}</div>}
  </div>;
}
