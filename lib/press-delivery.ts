import { createHash } from 'node:crypto';

import type { Attachment, FileFormat, Target } from './press-briefing';

export type GeneratedFile = {format:FileFormat; name:string; media:string; data:Uint8Array};
export type Receipt = {ok:boolean;at:number;status?:number;files?:Attachment[]};

// Only the API operator configures destinations. Resolve again at send time so a
// queued issue cannot silently follow a changed destination or a revoked binding.
function resolveDelivery(watchId: string, tokenHash: string) {
  const config = process.env.WPR_REPORT_DELIVERIES;
  if (!config || !watchId || !tokenHash) return;
  try {
    const rows: unknown = JSON.parse(config);
    if (!Array.isArray(rows)) return;
    const matches = rows.filter(row => row?.watchId === watchId && row.tokenHash === tokenHash);
    if (matches.length !== 1) return;

    const { url, label, secret, formats } = matches[0];
    if(formats!==undefined && (!Array.isArray(formats)||!formats.length||formats.length>3||
      formats.some(f=>!['pdf','hwpx','ebook'].includes(f))||new Set(formats).size!==formats.length))return;
    if (typeof label !== 'string' || !label.trim() || label.length > 100 ||
        /[\u0000-\u001f\u007f]|:\/\//.test(label)) return;
    if (typeof secret !== 'string' || !/^[\x21-\x7e]+$/.test(secret)) return;
    if (typeof url !== 'string' || !/^https:\/\/[^/?#@]+(?:[/?]|$)/i.test(url) ||
        /[\\#\s\u0000-\u001f\u007f]/.test(url)) return;
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) return;
    const id = createHash('sha256')
      .update(JSON.stringify([watchId, tokenHash, endpoint.href, label.trim(),...(formats?[formats]:[])]))
      .digest('hex');
    return { id, label: label.trim(), url: endpoint.href, secret, formats:formats as FileFormat[]|undefined };
  } catch {
    return;
  }
}

export function deliveryTarget(watchId: string, tokenHash: string): Target | undefined {
  const target = resolveDelivery(watchId, tokenHash);
  if (target) return { label: target.label, id: target.id,...(target.formats?{formats:target.formats}:{}) };
}

export async function deliverBrief(
  watchId: string, tokenHash: string, targetId: string, key: string, payload: unknown
): Promise<boolean> {
  return (await deliverBriefWithReceipt(watchId,tokenHash,targetId,key,payload)).ok;
}

// Require a bounded acknowledgement for every file. A generic 200 page cannot
// establish receipt of a specific report, even on the correct endpoint.
async function acknowledged(response:Response,key:string,files:Attachment[]){
  const reader=response.body?.getReader();
  if(!reader)return false;
  const chunks:Uint8Array[]=[];
  let bytes=0;
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      if((bytes+=value.length)>16384)return false;
      chunks.push(value);
    }
    const ack=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return ack?.deliveryId===key && (ack.ok===undefined || ack.ok===true) &&
      Array.isArray(ack.files) && ack.files.length===files.length &&
      files.every(file=>ack.files.some((f:Attachment)=>f?.format===file.format && f.sha256===file.sha256 &&
        (f.name===undefined || f.name===file.name) && (f.bytes===undefined || f.bytes===file.bytes)));
  }catch{return false;}
  finally{void reader.cancel().catch(()=>{});}
}

export async function deliverBriefWithReceipt(
  watchId:string,tokenHash:string,targetId:string,key:string,payload:unknown,attachments:GeneratedFile[]=[],
  priorFiles?:Attachment[],
):Promise<Receipt> {
  const target=resolveDelivery(watchId,tokenHash);
  const failure=()=>({ok:false,at:Date.now()});
  if(!target || target.id!==targetId || !key.trim() || /[\u0000-\u001f\u007f]/.test(key))return failure();
  const expected=target.formats??[];
  if(expected.length!==attachments.length || (priorFiles && priorFiles.length!==attachments.length) ||
    attachments.some((file,i)=>file.format!==expected[i]||!file.data.byteLength))return failure();
  let files:Attachment[]|undefined;
  try{
    let body:string|FormData;
    const headers:Record<string,string>={
      'Authorization':'Bearer '+target.secret,
      'Idempotency-Key':/^[\x21-\x7e]+$/.test(key)?key:encodeURIComponent(key),
    };
    if(attachments.length){
      files=attachments.map(({format,name,data})=>({format,name,bytes:data.byteLength,
        sha256:createHash('sha256').update(data).digest('hex')}));
      // A receiver may have committed the previous attempt before its response was lost.
      // Never send different content under an idempotency key it already saw.
      if(priorFiles && files.some((file,i)=>{
        const prior=priorFiles[i];
        return prior?.format!==file.format || prior.name!==file.name ||
          prior.bytes!==file.bytes || prior.sha256!==file.sha256;
      }))return failure();
      const form=new FormData();
      form.set('metadata',JSON.stringify({deliveryId:key,payload,files}));
      for(const {format,name,data,media} of attachments)
        form.set(format,new Blob([new Uint8Array(data)],{type:media}),name);
      body=form;
    }else{
      headers['Content-Type']='application/json';
      body=JSON.stringify(payload);
      if(body===undefined)return failure();
    }
    const response=await fetch(target.url,{method:'POST',redirect:'error',credentials:'omit',
      signal:AbortSignal.timeout(files?25_000:10_000),headers,body});
    let ok=response.status>=200 && response.status<300;
    if(files&&ok)ok=await acknowledged(response,key,files);
    else void response.body?.cancel().catch(()=>{});
    return {ok,at:Date.now(),status:response.status,...(files?{files}:{})};
  }catch{
    return {...failure(),...(files?{files}:{})};
  }
}
