'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { clipLabel, clippingKind, clippingLimits, rasterScale, region, type ClipLabel, type Rectangle, type Size } from '@/lib/press-clipping';

type Source={pages:number;draw:(page:number,canvas:HTMLCanvasElement)=>Promise<void>};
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

  // Bundle the worker on the same origin. Render pixels only, without annotation,
  // form, link or scripting layers. Never pass the source URL or file name.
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
    return {pages:doc.numPages,async draw(n,canvas){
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

function Editor({file,clear}:{file:File;clear:()=>void}){
  const [source,setSource]=useState<Source>();
  const [page,setPage]=useState(1);
  const [size,setSize]=useState<Size>();
  const [area,setArea]=useState<Rectangle>(empty);
  const [error,setError]=useState('');
  const canvas=useRef<HTMLCanvasElement>(null);
  const start=useRef<{x:number;y:number;id:number}|null>(null);
  const [meta,setMeta]=useState<ClipLabel>({source:'',date:'',id:'',page:'1'});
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
    setPage(next);setArea(empty);setSize(undefined);setError('');start.current=null;
    setMeta({...meta,page:String(next),id:''});
  }
  function pick(e:PointerEvent<HTMLCanvasElement>){
    if(!size||!e.isPrimary)return;
    const bounds=e.currentTarget.getBoundingClientRect();
    const point={x:(e.clientX-bounds.left)*size.width/bounds.width,y:(e.clientY-bounds.top)*size.height/bounds.height};
    if(e.type==='pointerdown'){
      if(e.button!==0)return;
      e.currentTarget.setPointerCapture(e.pointerId);
      start.current={...point,id:e.pointerId};
      setError('');
    }
    if(start.current?.id!==e.pointerId)return;
    setArea(region(start.current,point,size));
    if(e.type==='pointerup')start.current=null;
  }
  function output(print:boolean){
    if(!canvas.current||!size)return;
    setError('');
    try{
      const info=clipLabel(meta,area,size);
      const result=renderClip(canvas.current,area,info);
      if(print){printClip(result);return;}
      result.toBlob(blob=>{
        if(!canvas.current)return;
        if(!blob){setError('이미지를 저장할 수 없습니다. 선택 영역을 줄여 주세요.');return;}
        const a=document.createElement('a');
        a.href=URL.createObjectURL(blob);
        a.download=[info.date,info.source,info.id].join('-').replace(/[^\p{L}\p{N}._-]/gu,'_').slice(0,80)+'.png';
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),1500);
      },'image/png');
    }catch(e){setError((e as Error).message);}
  }
  return <>
    <div className="fm-line">
      {source&&source.pages>1&&<>
        <button type="button" disabled={page===1||(!size&&!error)} onClick={()=>move(page-1)}>이전 면</button>
        <strong>{page} / {source.pages}쪽</strong>
        <button type="button" disabled={page===source.pages||(!size&&!error)} onClick={()=>move(page+1)}>다음 면</button>
      </>}
      <button type="button" onClick={clear}>파일 닫기</button>
    </div>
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
        <p>저장·인쇄 전에 기사 범위와 글자 표시를 확인하세요. 표준 평가 CSV에서 매체유형을 ‘지면’으로 설정하고 아래와 같은 매체명·기사ID를 사용하세요.</p>
        <label>매체명<input autoComplete="off" value={meta.source} maxLength={150} onChange={e=>setMeta({...meta,source:e.target.value})}/></label>
        <div className="pc-coordinates">
          <label>발행일<input type="date" value={meta.date} onChange={e=>setMeta({...meta,date:e.target.value})}/></label>
          <label>지면 번호<input autoComplete="off" maxLength={24} value={meta.page} onChange={e=>setMeta({...meta,page:e.target.value})}/></label>
        </div>
        <label>기사ID<input autoComplete="off" value={meta.id} placeholder="개별 기사 식별 코드" maxLength={300} onChange={e=>setMeta({...meta,id:e.target.value})}/></label>
        <div className="fm-line">
          <button type="button" className="fm-primary" onClick={()=>output(false)}>PNG 저장</button>
          <button type="button" onClick={()=>output(true)}>기사 인쇄</button>
        </div>
      </div>}
    </div>
    {error&&<p role="alert" className="fm-warn">{error}</p>}
  </>;
}

export function PressClipping(){
  const [rights,setRights]=useState(false);
  const [file,setFile]=useState<File>();
  return <details className="pc-clip">
    <summary>지면 기사 자르기 · 내 파일</summary>
    <p>권한을 확보한 PDF(최대 100쪽), PNG, JPEG 파일 1개를 이 탭에서만 처리합니다. 한 파일은 20MB, 이미지는 2,000만 화소까지 가능합니다. 언론사 공급망과 연결되지 않으며 업로드나 자동 저장은 없습니다.</p>
    <label className="fm-check"><input type="checkbox" checked={rights} onChange={e=>{setFile(undefined);setRights(e.target.checked);}}/>
      이 지면을 열람하고 선택한 기사를 복제·저장·인쇄할 이용권이 있습니다.</label>
    {!file?<label>지면 파일 선택<input type="file" disabled={!rights} accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
      onChange={e=>{if(rights)setFile(e.target.files?.[0]);}}/></label>:<Editor file={file} clear={()=>{setFile(undefined);setRights(false);}}/>}
  </details>;
}
