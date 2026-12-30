'use client';

import { useState } from 'react';
import { parseClipProject } from '@/lib/press-clipping';
import type { ClipPage } from '@/lib/press-ebook';
import { plateBytes } from '@/lib/press-limits';
import { EbookActions } from './press-ebook';

export function PlateEditor({local,dirty,attached,clips,attach,detach}:{
  local:boolean;dirty:boolean;attached:number;clips?:ClipPage[];
  attach:(clips:ClipPage[])=>void;detach:()=>void;
}){
  const [error,setError]=useState('');
  const [reading,setReading]=useState(false);
  async function importFile(file:File){
    setReading(true);setError('');
    try{
      if(file.size>plateBytes)throw Error('편집본이 3.2MB를 넘습니다. 이미지 크기를 줄여 다시 저장하세요.');
      const items=parseClipProject(await file.text());
      for(const item of items){
        const image=new Image();
        image.src=item.image;
        await image.decode().catch(()=>{throw Error('지면 이미지가 손상됐습니다. 다시 편집해 주세요.');});
      }
      const action=local?'이 탭의 초안에만 넣습니다.':'이 계정의 초안에 최대 7일간 보관합니다. 서버 보관과 내부 열람 권한을 확인하셨나요?';
      if(window.confirm('지면 '+items.length+'건을 '+action+(attached?' 이전 편집본은 교체됩니다.':'')))attach(items);
    }catch(e){setError((e as Error).message);}
    finally{setReading(false);}
  }
  return <div className="pb-plates">
    <div className="fm-line">
      <b>지면 스크랩 {attached?attached+'건':'· 선택 사항'}</b>
      <a href="/monitor/quality/#clipping" target="_blank" rel="noreferrer">지면 편집기 열기 ↗</a>
    </div>
    <p className="fm-dim">편집기에서 저장한 편집본 파일을 선택하세요. 원본 PDF는 기기에 남고, 선택한 기사와 입력한 문구만 연결합니다. 최대 30건, 3.2MB입니다.</p>
    <div className="fm-tools">
      <label>{attached?'편집본 교체':'편집본 연결'}<input type="file" accept=".json,application/json" disabled={dirty||reading}
        onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void importFile(file);}}/></label>
      {clips?.length?<EbookActions report={null} clips={clips}/>:null}
      {!!attached&&<button disabled={dirty||reading} onClick={()=>{
        if(window.confirm('초안의 지면 편집본을 삭제할까요?'))detach();
      }}>편집본 삭제</button>}
    </div>
    {dirty&&<p className="fm-dim">편집본을 바꾸기 전에 초안을 저장하세요.</p>}
    {reading&&<p role="status">이미지를 확인하고 있습니다.</p>}
    {error&&<p role="alert" className="fm-warn">{error}</p>}
  </div>;
}
