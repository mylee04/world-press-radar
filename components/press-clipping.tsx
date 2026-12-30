'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { checkCrop, checkSourceFiles, clipDetails, clipLabel, clippingKind, clippingLimits,
  makeClipProject, parseClipProject, rasterScale, region, searchKey,
  type ClipDetails, type ClipLabel, type Rectangle, type Size } from '@/lib/press-clipping';
import type { ClipPage } from '@/lib/press-ebook';
import { plateBytes } from '@/lib/press-limits';
import { EbookActions } from './press-ebook';
import { PdfSearch } from './press-clip-search';
import styles from './press-clipping.module.css';

type Source={
  pages:number;
  draw:(page:number,canvas:HTMLCanvasElement)=>Promise<void>;
  text?:(page:number,signal:AbortSignal)=>Promise<string>;
};
type Sheet={file:File;key:number;page:number;source:string;date:string};
const empty={x:0,y:0,width:0,height:0};
const fields={x:'왼쪽',y:'위쪽',width:'너비',height:'높이'};
function context(canvas:HTMLCanvasElement){
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('브라우저에서 이미지를 처리할 수 없습니다.');
  return ctx;
}

async function load(file:File,signal:AbortSignal):Promise<Source>{
  if(file.size>clippingLimits.bytes)throw Error('파일은 20MB까지 열 수 있습니다.');
  const data=new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const kind=clippingKind(data);
  if(kind!=='pdf'){
    const bitmap=await createImageBitmap(new Blob([data],{type:kind}));
    if(signal.aborted){bitmap.close();signal.throwIfAborted();}
    signal.addEventListener('abort',()=>bitmap.close(),{once:true});
    const scale=rasterScale(bitmap,false);
    return {pages:1,async draw(_,canvas){
      canvas.width=Math.floor(bitmap.width*scale);
      canvas.height=Math.floor(bitmap.height*scale);
      context(canvas).drawImage(bitmap,0,0,canvas.width,canvas.height);
    }};
  }

  // Only worker code loads over the network. Search text stays in this tab.
  // Do not enable annotation, form, link or scripting layers.
  const pdf=await import('pdfjs-dist');
  signal.throwIfAborted();
  pdf.GlobalWorkerOptions.workerSrc=new URL('pdfjs-dist/build/pdf.worker.min.mjs',import.meta.url).toString();
  const task=pdf.getDocument({data,useWorkerFetch:false,useWasm:false,enableXfa:false,
    maxImageSize:clippingLimits.pixels,stopAtErrors:true,verbosity:0});
  const destroy=()=>{void task.destroy().catch(()=>{});};
  signal.addEventListener('abort',destroy,{once:true});
  try{
    const doc=await task.promise;
    if(doc.numPages<1||doc.numPages>clippingLimits.pages)throw Error('PDF는 1~100쪽까지 열 수 있습니다.');
    const permissions=await doc.getPermissions();
    if(permissions&&(!permissions.has(pdf.PermissionFlag.COPY)||!permissions.has(pdf.PermissionFlag.PRINT)))
      throw Error('복사 또는 인쇄에 제한이 있는 PDF는 사용할 수 없습니다.');
    return {pages:doc.numPages,async text(n,searchSignal){
      const page=await doc.getPage(n);
      searchSignal.throwIfAborted();
      const reader=page.streamTextContent().getReader();
      const cancel=()=>{void reader.cancel(new Error('검색 중지')).catch(()=>{});};
      searchSignal.addEventListener('abort',cancel,{once:true});
      try{
        let text='';
        for(;;){
          const {done,value}=await reader.read();
          searchSignal.throwIfAborted();
          if(done)break;
          for(const item of value.items){
            if(!('str' in item))continue;
            if(text.length+item.str.length>250_000){cancel();throw Error('면당 검색 범위 초과');}
            text+=item.str;
          }
        }
        return searchKey(text);
      }finally{
        searchSignal.removeEventListener('abort',cancel);
        page.cleanup();
      }
    },async draw(n,canvas){
      const page=await doc.getPage(n);
      const scale=rasterScale(page.getViewport({scale:1}),true);
      const viewport=page.getViewport({scale});
      canvas.width=Math.floor(viewport.width);
      canvas.height=Math.floor(viewport.height);
      const render=page.render({canvas,viewport,annotationMode:pdf.AnnotationMode.DISABLE});
      try{await render.promise;}finally{page.cleanup();}
    }};
  }catch(e){
    signal.removeEventListener('abort',destroy);destroy();
    throw e;
  }
}

function renderClip(original:HTMLCanvasElement,area:Rectangle,meta:ClipLabel){
  const canvas=document.createElement('canvas');
  const width=canvas.width=Math.max(area.width,720);
  const fontSize=Math.max(20,Math.ceil(width/48));
  const font='600 '+fontSize+'px sans-serif';
  const lineHeight=Math.ceil(fontSize*1.5);
  const ctx=context(canvas);
  ctx.font=font;
  const lines:string[]=[];
  for(const value of [meta.source+'  ·  '+meta.date+'  ·  지면 '+meta.page,'기사ID  '+meta.id]){
    let line='';
    for(const ch of value){
      if(ctx.measureText(line+ch).width>width-48){lines.push(line);line='';}
      line+=ch;
    }
    lines.push(line);
  }
  const header=lines.length*lineHeight+32;
  canvas.height=area.height+header;
  ctx.fillStyle='white';ctx.fillRect(0,0,width,canvas.height);
  ctx.fillStyle='#123749';ctx.font=font;ctx.textBaseline='middle';
  lines.forEach((line,i)=>ctx.fillText(line,24,16+(i+.5)*lineHeight));
  ctx.drawImage(original,area.x,area.y,area.width,area.height,Math.floor((width-area.width)/2),header,area.width,area.height);
  return canvas;
}

// Print just the new bitmap, not the source newspaper or the surrounding dashboard.
function printClip(clip:HTMLCanvasElement){
  const frame=document.createElement('iframe');
  frame.title='선택한 기사 인쇄';
  frame.style.cssText='position:fixed;left:-10000px;top:0;width:800px;height:1100px;border:0';
  document.body.append(frame);
  const popup=frame.contentWindow;
  if(!popup){frame.remove();throw Error('인쇄창을 열 수 없습니다.');}
  const doc=popup.document;
  doc.title='기사 스크랩';
  doc.body.style.margin='0';
  clip.style.cssText='display:block;max-width:100%;max-height:94vh;margin:auto;object-fit:contain';
  doc.body.append(clip);
  popup.addEventListener('afterprint',()=>frame.remove(),{once:true});
  setTimeout(()=>frame.remove(),120000);
  popup.focus();
  popup.print();
}

function download(blob:Blob,filename:string){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=filename;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}

function cropImage(original:HTMLCanvasElement,area:Rectangle,side:number){
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,side/Math.max(area.width,area.height));
  canvas.width=Math.round(area.width*scale);
  canvas.height=Math.round(area.height*scale);
  const ctx=context(canvas);
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(original,area.x,area.y,area.width,area.height,0,0,canvas.width,canvas.height);
  const image=canvas.toDataURL('image/jpeg',.89);
  canvas.width=canvas.height=0;
  return image;
}

function Details({meta,update}:{meta:ClipDetails;update:(fields:Partial<ClipDetails>)=>void}){
  return <>
    <label>매체명<input autoComplete="off" value={meta.source} maxLength={150} onChange={e=>update({source:e.target.value})}/></label>
    <div className="pc-coordinates">
      <label>발행일<input type="date" value={meta.date} onChange={e=>update({date:e.target.value})}/></label>
      <label>지면 번호<input autoComplete="off" maxLength={24} value={meta.page} onChange={e=>update({page:e.target.value})}/></label>
    </div>
    <label>기사 제목<input autoComplete="off" maxLength={300} value={meta.title} onChange={e=>update({title:e.target.value})}/></label>
    <label>요약 · 선택<textarea rows={3} autoComplete="off" maxLength={600} value={meta.summary} onChange={e=>update({summary:e.target.value})}/></label>
  </>;
}

function Editor({sheet,update,add,count}:{
  sheet:Sheet;update:(fields:Partial<Sheet>)=>void;add:(clip:ClipPage)=>void;count:number;
}){
  const {file,page}=sheet;
  const [source,setSource]=useState<Source>();
  const [size,setSize]=useState<Size>();
  const [area,setArea]=useState<Rectangle>(empty);
  const [error,setError]=useState('');
  const [saved,setSaved]=useState('');
  const [resolution,setResolution]=useState(1800);
  const canvas=useRef<HTMLCanvasElement>(null);
  const start=useRef<{x:number;y:number;id:number}|null>(null);
  const [id,setId]=useState('');
  const [meta,setMeta]=useState<ClipDetails>({source:sheet.source,date:sheet.date,title:'',summary:'',page:String(page)});
  useEffect(()=>{
    const controller=new AbortController();
    load(file,controller.signal).then(doc=>{
      if(!controller.signal.aborted)setSource(doc);
    }).catch(e=>{
      if(controller.signal.aborted)return;
      setError(e?.name==='Error'&&/[가-힣]/.test(e.message)?e.message:'파일을 열 수 없습니다. 손상되거나 암호가 있는 파일인지 확인하세요.');
    });
    return ()=>controller.abort();
  },[file]);
  useEffect(()=>{
    const target=canvas.current;
    if(!source||!target)return;
    let active=true;
    source.draw(page,target).then(()=>{
      if(active)setSize({width:target.width,height:target.height});
    }).catch(()=>{if(active)setError('이 면을 표시할 수 없습니다. 다른 면이나 파일을 선택하세요.');});
    return ()=>{active=false;};
  },[source,page]);
  function move(next:number){
    if(next===page)return;
    update({page:next});setArea(empty);setSize(undefined);setError('');start.current=null;
    setMeta({...meta,page:String(next),title:'',summary:''});
    setId('');setSaved('');
  }
  function pick(e:PointerEvent<HTMLCanvasElement>){
    if(!size||!e.isPrimary)return;
    const bounds=e.currentTarget.getBoundingClientRect();
    const point={x:(e.clientX-bounds.left)*size.width/bounds.width,y:(e.clientY-bounds.top)*size.height/bounds.height};
    if(e.type==='pointerdown'){
      if(e.button!==0)return;
      e.currentTarget.setPointerCapture(e.pointerId);
      start.current={...point,id:e.pointerId};
      setError('');setSaved('');
    }
    if(start.current?.id!==e.pointerId)return;
    setArea(region(start.current,point,size));
    if(e.type==='pointerup')start.current=null;
  }
  function output(print:boolean){
    if(!canvas.current||!size)return;
    setError('');
    try{
      const info=clipLabel({...meta,id},area,size);
      const result=renderClip(canvas.current,area,info);
      if(print){printClip(result);return;}
      result.toBlob(blob=>{
        if(!canvas.current)return;
        if(!blob){setError('이미지를 저장할 수 없습니다. 선택 영역을 줄여 주세요.');return;}
        download(blob,[info.date,info.source,info.id].join('-').replace(/[^\p{L}\p{N}._-]/gu,'_').slice(0,80)+'.png');
      },'image/png');
    }catch(e){setError((e as Error).message);}
  }
  function append(){
    if(!canvas.current||!size)return;
    setError('');setSaved('');
    try{
      checkCrop(area,size);
      const info=clipDetails(meta);
      add({...info,image:cropImage(canvas.current,area,resolution)});
      setSaved('편집본 '+(count+1)+'번째에 추가했습니다. 계속 자르거나 아래에서 순서를 확인하세요.');
      setArea(empty);setMeta({...info,title:'',summary:''});setId('');
    }catch(e){setError((e as Error).message);}
  }
  return <>
    {source?.text&&<PdfSearch pages={source.pages} read={source.text} page={page} loading={!size&&!error} move={move}/>}
    {source&&source.pages>1&&<div className={styles.pager}>
        <button type="button" disabled={page===1||(!size&&!error)} onClick={()=>move(page-1)}>이전 면</button>
        <select aria-label="PDF 면 이동" value={page} disabled={!size&&!error} onChange={e=>move(Number(e.target.value))}>
          {Array.from({length:source.pages},(_,i)=><option key={i} value={i+1}>{i+1} / {source.pages}면</option>)}
        </select>
        <button type="button" disabled={page===source.pages||(!size&&!error)} onClick={()=>move(page+1)}>다음 면</button>
    </div>}
    {!size&&!error&&<p role="status">지면을 여는 중입니다.</p>}
    <div className="pc-editor">
      <div className="pc-page" hidden={!size}>
        <canvas ref={canvas} key={page} aria-label="기사 영역 선택용 지면" onPointerDown={pick} onPointerMove={pick}
          onPointerUp={pick} onLostPointerCapture={()=>{start.current=null;}}/>
        {size&&area.width>0&&area.height>0&&<span style={{left:area.x/size.width*100+'%',top:area.y/size.height*100+'%',
          width:area.width/size.width*100+'%',height:area.height/size.height*100+'%'}}/>}
      </div>
      {size&&<div className="pc-fields">
        <p>기사 영역을 드래그하거나 숫자로 조정하세요. 왼쪽 위부터 재며 단위는 픽셀입니다. 지면 크기 {size.width} × {size.height}px</p>
        <div className="pc-coordinates">
          {(Object.keys(fields) as (keyof Rectangle)[]).map(field=><label key={field}>{fields[field]}
            <input type="number" min="0" max={field==='x'||field==='width'?size.width:size.height}
              value={area[field]} onChange={e=>setArea({...area,[field]:Number(e.target.value)})}/>
          </label>)}
        </div>
        <Details meta={meta} update={fields=>{
          const next={...meta,...fields};setMeta(next);
          if('source' in fields||'date' in fields)update({source:next.source,date:next.date});
        }}/>
        <label>편집본 이미지 크기<select value={resolution} onChange={e=>setResolution(Number(e.target.value))}>
          <option value={1200}>작게 · 최대 1,200px</option>
          <option value={1800}>보통 · 최대 1,800px</option>
          <option value={3000}>크게 · 최대 3,000px</option>
        </select></label>
        <button type="button" className="fm-primary" disabled={count>=clippingLimits.clips} onClick={append}>
          {count>=clippingLimits.clips?'편집본 30건 한도 도달':'선택 영역을 편집본에 추가'}
        </button>
        {saved&&<span role="status">{saved}</span>}
        <details className={styles.single}>
          <summary>평가용 기사 한 건 저장·인쇄</summary>
          <p>표준 평가 CSV의 지면 매체명·기사ID를 사용하세요. PNG와 인쇄본에는 이 식별 정보가 들어갑니다. 편집본에는 기사ID가 들어가지 않습니다.</p>
          <label>기사ID<input autoComplete="off" value={id} placeholder="개별 기사 식별 코드" maxLength={300} onChange={e=>setId(e.target.value)}/></label>
          <div className="fm-line">
            <button type="button" onClick={()=>output(false)}>PNG 저장</button>
            <button type="button" onClick={()=>output(true)}>기사 인쇄</button>
          </div>
        </details>
        {error&&<p role="alert" className="fm-warn">{error}</p>}
      </div>}
    </div>
    {!size&&error&&<p role="alert" className="fm-warn">{error}</p>}
  </>;
}


function localProject(items:ClipPage[]){
  const {clips,json,bytes,pixels}=makeClipProject(items);
  return {clips,json,bytes,pixels};
}
type Project=ReturnType<typeof localProject>;

function Issue({project,replace}:{project:Project;replace:(clips:ClipPage[])=>void}){
  const [edit,setEdit]=useState<{at:number;meta:ClipDetails}>();
  const [error,setError]=useState('');
  const {clips,json,bytes,pixels}=project;
  function move(from:number,to:number){
    const next=clips.slice();
    next.splice(to,0,...next.splice(from,1));
    replace(next);
  }
  function save(){
    if(!edit)return;
    try{
      const details=clipDetails(edit.meta);
      replace(clips.map((clip,i)=>i===edit.at?{...details,image:clip.image}:clip));
      setEdit(undefined);setError('');
    }catch(e){setError((e as Error).message);}
  }
  return <section className={styles.issue} aria-label="지면 편집본">
    <div className={styles.heading}>
      <strong>편집본 · {clips.length} / 30건</strong>
      <span>{(bytes/1e6).toFixed(2)} / 6MB · {Math.ceil(pixels/10000).toLocaleString('ko-KR')} / 3,000만 화소</span>
    </div>
    {bytes>plateBytes&&<p className="fm-warn">승인 화면의 3.2MB 한도를 넘었습니다. 이 기기에서는 저장할 수 있습니다. 승인용은 이미지를 작게 다시 자르거나 여러 편집본으로 나눠 주세요.</p>}
    <ol className={styles.list}>
      {clips.map((clip,i)=><li key={i}>
        <img src={clip.image} alt={clip.source+' '+clip.page+'면 스크랩'} loading="lazy"/>
        {edit?.at===i?<div className="pc-fields">
          <Details meta={edit.meta} update={patch=>setEdit({...edit,meta:{...edit.meta,...patch}})}/>
          {error&&<p role="alert" className="fm-warn">{error}</p>}
          <div className="fm-line">
            <button type="button" className="fm-primary" onClick={save}>수정 적용</button>
            <button type="button" onClick={()=>{setEdit(undefined);setError('');}}>취소</button>
          </div>
        </div>:<div>
          <span className="fm-dim">{i+1} · {clip.source} · {clip.date} · 지면 {clip.page}</span>
          <strong>{clip.title}</strong>
          {clip.summary&&<p>{clip.summary}</p>}
          <div className="fm-line">
            <button type="button" disabled={!!edit||i===0} onClick={()=>move(i,i-1)}>위로</button>
            <button type="button" disabled={!!edit||i===clips.length-1} onClick={()=>move(i,i+1)}>아래로</button>
            <button type="button" disabled={!!edit} onClick={()=>setEdit({at:i,meta:clip})}>정보 수정</button>
            <button type="button" disabled={!!edit} onClick={()=>{
              if(window.confirm((i+1)+'번째 기사를 편집본에서 삭제할까요?'))replace(clips.filter((_,n)=>n!==i));
            }}>삭제</button>
          </div>
        </div>}
      </li>)}
    </ol>
    {!edit&&<>
      <div className="fm-line">
        <button type="button" className="fm-primary" onClick={()=>download(new Blob([json],{type:'application/json'}),'press-clips-'+clips[0].date+'.json')}>
          편집본 저장 (.json)
        </button>
        <button type="button" onClick={()=>{if(window.confirm('편집본의 모든 기사를 비울까요? 저장하지 않은 기사는 사라집니다.'))replace([]);}}>편집본 비우기</button>
      </div>
      <div className="fm-line">
        <EbookActions report={null} clips={clips} filename={'press-clips-'+clips[0].date}/>
        <span>전체 인쇄는 전자책에서 할 수 있습니다.</span>
      </div>
    </>}
  </section>;
}

function Workbench(){
  const [sheets,setSheets]=useState<Sheet[]>([]);
  const [active,setActive]=useState(0);
  const [project,setProject]=useState<Project>();
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const nextKey=useRef(0);
  const importTask=useRef<AbortController|null>(null);
  const current=sheets[active];
  const clips=project?.clips??[];
  useEffect(()=>()=>importTask.current?.abort(),[]);
  function replace(next:ClipPage[]){
    setProject(next.length?localProject(next):undefined);
    setError('');
  }
  function open(files:File[]){
    if(!files.length)return;
    setError('');
    try{
      checkSourceFiles([...sheets.map(x=>x.file),...files]);
      const added=files.map(file=>({key:++nextKey.current,file,page:1,source:'',date:''}));
      setActive(sheets.length);
      setSheets([...sheets,...added]);
    }catch(e){setError((e as Error).message);}
  }
  async function reopen(file:File){
    if(importTask.current)return;
    const controller=new AbortController();
    importTask.current=controller;
    setError('');setLoading(true);
    try{
      if(file.size>clippingLimits.projectBytes)throw Error('편집본은 6MB까지 열 수 있습니다.');
      const data=await file.text();
      controller.signal.throwIfAborted();
      const added=parseClipProject(data);
      const next=localProject([...clips,...added]);
      for(const clip of added){
        const img=new Image();
        img.src=clip.image;
        try{await img.decode();}catch{throw Error('편집본에 읽을 수 없는 이미지가 있습니다.');}
        controller.signal.throwIfAborted();
      }
      setProject(next);
    }catch(e){if(!controller.signal.aborted)setError((e as Error).message);}
    finally{importTask.current=null;if(!controller.signal.aborted)setLoading(false);}
  }
  return <fieldset disabled={loading}>
    <div className={styles.files}>
      <label>지면 파일 선택 · 여러 개 가능
        <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
          onChange={e=>{open(Array.from(e.target.files??[]));e.target.value='';}}/>
      </label>
      <label>편집본 {clips.length?'이어 붙이기':'열기'} · JSON
        <input type="file" accept=".json,application/json"
          onChange={e=>{const file=e.target.files?.[0];if(file)void reopen(file);e.target.value='';}}/>
      </label>
    </div>
    {loading&&<p role="status">편집본 이미지를 확인하고 있습니다.</p>}
    {error&&<p role="alert" className="fm-warn">{error}</p>}
    {current&&<>
      <div className={styles.tabs}>
        <select aria-label="작업할 지면 파일" value={active} onChange={e=>setActive(Number(e.target.value))}>
          {sheets.map(({file,key},i)=><option key={key} value={i}>{i+1} / {sheets.length} · {file.name}</option>)}
        </select>
        <button type="button" onClick={()=>{
          setSheets(sheets.filter((_,i)=>i!==active));
          setActive(Math.max(0,Math.min(active,sheets.length-2)));setError('');
        }}>파일 닫기</button>
      </div>
      <p>다른 파일이나 면으로 이동하기 전에 선택한 기사를 편집본에 추가하세요. 편집본에는 원본 파일 없이 선택한 영역과 기사 정보만 담깁니다.</p>
      <Editor key={current.key} sheet={current} update={patch=>setSheets(items=>items.map(x=>x.key===current.key?{...x,...patch}:x))}
        add={clip=>replace([...clips,clip])} count={clips.length}/>
    </>}
    {project&&<Issue project={project} replace={replace}/>}
  </fieldset>;
}

export function PressClipping(){
  const [rights,setRights]=useState(false);
  const desk=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    const open=()=>{if(location.hash==='#clipping'&&desk.current)desk.current.open=true;};
    open();
    window.addEventListener('hashchange',open);
    return ()=>window.removeEventListener('hashchange',open);
  },[]);
  return <details id="clipping" ref={desk} className="pc-clip">
    <summary>지면 기사 자르기 · 편집본과 전자책 만들기</summary>
    <p>PDF(최대 100쪽), PNG, JPEG를 한 번에 12개, 합계 100MB까지 엽니다. 파일당 최대 20MB, 이미지당 2,000만 화소입니다. 이 탭에서만 처리하고 자동 업로드·저장하지 않습니다.</p>
    <p>편집본은 최대 30건, 합계 3,000만 화소입니다. 내 기기에는 6MB까지 저장할 수 있고 승인 화면에 첨부할 때는 3.2MB 이하여야 합니다. 권한 확인을 해제하거나 페이지를 떠나면 저장하지 않은 편집 내용은 사라집니다.</p>
    <label className="fm-check"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/>
      이 지면을 열람하고 기사를 복제·편집·저장·인쇄할 이용권이 있습니다.</label>
    {rights&&<Workbench/>}
  </details>;
}
