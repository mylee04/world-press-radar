import { createHash } from 'node:crypto';
import type { Corpus } from './press-match';

// Token-independent cache contains only hashes and vectors. No disk or external inference.
const cache = new Map<string,number[]>();
let currentModel='';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export async function embed(texts:string[]):Promise<{vectors:Corpus; model:string}> {
  const health = await fetch('http://127.0.0.1:4197/health',{signal:AbortSignal.timeout(3000),redirect:'error'});
  if(!health.ok) throw Error('모델 대기 중');
  const {model} = await health.json() as {model:string};
  if (!model) throw Error('모델 미확인');
  if(currentModel!==model){cache.clear();currentModel=model;}
  const unique=[...new Set(texts)];
  const vectors:Corpus=new Map();
  const queue:string[]=[];
  for(const text of unique){
    const id=hash(text);
    const found=cache.get(id);
    if(found) {
      // Keep hot headlines across successive domestic and international scans.
      cache.delete(id);
      cache.set(id,found);
      vectors.set(text,found);
    } else queue.push(text);
  }
  for(let i=0;i<queue.length;i+=32){
    const batch=queue.slice(i,i+32);
    const response=await fetch('http://127.0.0.1:4197/embed',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({texts:batch}),signal:AbortSignal.timeout(30000),redirect:'error'
    });
    if(!response.ok) throw Error('벡터 처리 오류');
    const data=await response.json() as {vectors:number[][];model:string};
    if(data.model!==model || data.vectors.length!==batch.length) throw Error('모델 응답 불일치');
    data.vectors.forEach((v,j)=>{
      if(!Array.isArray(v)||v.length!==384||!v.every(Number.isFinite)) throw Error('벡터 형식 오류');
      vectors.set(batch[j],v);
      if(cache.size>=24576) cache.delete(cache.keys().next().value!);
      cache.set(hash(batch[j]),v);
    });
  }
  return {model,vectors};
}
