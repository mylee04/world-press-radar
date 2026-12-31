'use client';

import { useRef, useState } from 'react';
import { compareIndex, indexBytes, libraryIndex, readIndex, type LibraryBook } from '@/lib/press-handover';
import styles from './press-handover.module.css';

type Comparison=ReturnType<typeof compareIndex>;
function save(data:unknown,name:string){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'}));
  a.download=name+'.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

export function PressHandover({books}:{books:LibraryBook[]}){
  const profiles=new Map(books.map(b=>[b.id,b.name]));
  const [selected,setSelected]=useState(profiles.size===1?books[0].id:'');
  const [result,setResult]=useState<Comparison>();
  const [reading,setReading]=useState(false);
  const [error,setError]=useState('');
  const [limit,setLimit]=useState(20);
  const input=useRef<HTMLInputElement>(null);
  function exportIndex(){
    setError('');
    try{save(libraryIndex(books,selected),'전자책-회차목록');}
    catch(e){setError((e as Error).message);}
  }
  async function compare(file:File){
    setReading(true);setResult(undefined);setError('');setLimit(20);
    try{
      if(!file.name.toLowerCase().endsWith('.json')||file.size>indexBytes)
        throw Error('2MB 이하의 JSON 파일을 선택하세요.');
      const current=libraryIndex(books,selected);
      const previous=readIndex(await file.text(),current.profile);
      setResult(compareIndex(previous,current));
    }catch(e){setError((e as Error).message);}
    finally{setReading(false);}
  }
  return <details className={styles.panel}>
    <summary>전자책 이관 사전 점검</summary>
    <div className={styles.body}>
      <p>서가 검색어와 관계없이 선택한 프로필의 등록 회차 전체를 대조합니다. 회차 목록에는 기사 내용과 계정 정보가 담기지 않습니다.</p>
      <div className={'fm-tools '+styles.tools}>
        <label>기관 프로필
          <select value={selected} disabled={reading} onChange={e=>{
            setSelected(e.target.value);setResult(undefined);setError('');
          }}>
            <option value="">프로필 선택</option>
            {[...profiles].map(([id,name])=><option key={id} value={id}>{name} ({books.filter(b=>b.id===id).length}건)</option>)}
          </select>
        </label>
        <button type="button" disabled={!selected||reading} onClick={exportIndex}>현재 목록 저장</button>
        <button type="button" className="fm-primary" disabled={!selected||reading} onClick={()=>input.current?.click()}>이전 목록과 대조</button>
        <input type="file" ref={input} hidden accept=".json,application/json" aria-label="이전 서가 목록" onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file)void compare(file);
        }}/>
      </div>
      <p className="fm-dim">동일한 프로필 이름으로 저장한 JSON 파일을 이 기기에서만 읽습니다. 날짜와 조간·석간이 같은 회차를 비교합니다. 중복 회차는 별도 집계합니다.</p>
      {reading&&<p role="status">목록을 대조하고 있습니다.</p>}
      {error&&<p role="alert" className="fm-warn">{error}</p>}
      {result&&<>
        <div className="fm-line">
          <b role="status">이전 {result.previousCount}건 · 현재 {result.currentCount}건</b>
          <button type="button" onClick={()=>save(result,'전자책-회차대조')}>대조 결과 저장</button>
        </div>
        <dl className={styles.totals}>
          {Object.entries(result.totals).map(([name,count])=>
            <div key={name}><dt>{name}</dt><dd className={count&&name!=='일치'?'fm-warn':''}>{count}회</dd></div>)}
        </dl>
        <p className="fm-dim">현재 없는 회차는 보관 기간 만료나 등록 취소 여부를 먼저 확인하세요. 시각은 한국시간 기준입니다.</p>
        {result.differences.length>0&&<ul className={styles.issues}>
          {result.differences.slice(0,limit).map(d=><li key={d.key}><b>{d.key} · {d.status}</b> <span>{d.description}</span></li>)}
        </ul>}
        {result.differences.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+20)}>차이 목록 더 보기</button>}
      </>}
      <p className="fm-dim">이 점검으로 데이터를 이전하거나 기사 본문, 기존 열람 주소, 사용자 권한의 승계를 확인할 수 없습니다.</p>
    </div>
  </details>;
}
