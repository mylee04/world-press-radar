import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { semanticInput } from './press-match';
import type { Brief, Suggestion } from './press-briefing';

const binary=process.env.WPR_SUMMARY_BIN || resolve(homedir(),'srv/world-press-radar/bin/press-summary');
export function canSummarize() {
  try {accessSync(binary,constants.X_OK);return true;} catch {return false;}
}

// Keep article text out of argv, environment, logs and the profile store.
function infer(title:string,text?:string):Promise<string>{
  return new Promise((accept,reject)=>{
    const fail=()=>reject(Error('로컬 요약 모델의 응답을 확인할 수 없습니다.'));
    const child=execFile(binary,[],{
      timeout:45000,encoding:'utf8',maxBuffer:8192,env:{NODE_ENV:process.env.NODE_ENV,HOME:homedir(),LANG:'ko_KR.UTF-8',PATH:'/usr/bin:/bin'}
    },(error,stdout)=>{if(error)fail();else accept(stdout);});
    child.stdin?.on('error',fail);
    child.stdin?.end(JSON.stringify({title,text}));
  });
}

// Reject common unsupported changes. This is a screen for reviewers, not a factual guarantee.
export function checkedDraft(raw:string,title:string,text?:string):Suggestion {
  const data=JSON.parse(raw);
  const value=typeof data?.summary==='string'?data.summary.trim().replace(/\s+/g,' '):'';
  const source=title+' '+(text??'');
  const digits=(s:string)=>s.normalize('NFKC').replaceAll(',','').match(/\d+(?:\.\d+)?/g)??[];
  const allowed=new Set(digits(source));
  const qualifiers=[/의혹|혐의|의심|추정/,/검토|논의|심의|제안|논란|촉구|요청|건의|주장|요구|추진/,/예정|전망|계획|예상|가능성|방침/,/부인|반박|사실무근|취소|철회|않|불가/];
  if(!/[가-힣]/u.test(value) || value.length>400 || value.length<8 || /https?:|[<>\u0000-\u001f]/i.test(value) ||
     digits(value).some(n=>!allowed.has(n)) || qualifiers.some(pattern=>pattern.test(title)&&!pattern.test(value)) ||
     typeof data?.model!=='string' || !data.model.trim() || data.model.length>80)
    throw Error('자동 검증을 통과하지 못했습니다.');
  return {summary:value,model:data.model,source:text?'text':'title'};
}
export type SummaryRequest={index?:number;text?:string;includedOnly?:boolean};
export function parseSummaryRequest(b:Brief,q:Record<string,unknown>):SummaryRequest {
  if(b.status!=='draft'||b.created!==q.created || b.version!==q.version)
    throw Error('초안이 변경되었습니다. 저장 후 다시 열어 주세요.');
  if(q.index===undefined && q.text===undefined) return {};
  if(typeof q.index!=='number'||!Number.isInteger(q.index)||!b.rows[q.index])
    throw Error('요약할 기사를 확인하세요.');
  if(!semanticInput(b.rows[q.index].article))throw Error('이 매체는 검색어로만 선별합니다.');
  if(q.text===undefined) return {index:q.index};
  if(q.permitted!==true||typeof q.text!=='string'||q.text.trim().length<30||q.text.length>3000)
    throw Error('이용 권한을 확인한 기사 내용 30~3,000자를 입력하세요.');
  return {index:q.index,text:q.text.trim()};
}

let queue=Promise.resolve();
const running=new Set<string>();
const jobKey=(id:string,b:Brief)=>id+'/'+b.key+'/'+b.created;
export const summarizing=(id:string,b:Brief)=>running.has(jobKey(id,b));

// Serialize inference across profiles. The editor owns edits and version, the worker owns suggestions only.
export function startSummary(id:string,b:Brief,request:SummaryRequest,
  persist:(index:number,value:Suggestion)=>boolean,generate=infer){
  const key=jobKey(id,b);
  if(running.has(key)||b.status!=='draft')return false;
  const indexes=request.index===undefined ?
    b.rows.map((_,i)=>i).filter(i=>(!request.includedOnly||b.edits[i].include)&&semanticInput(b.rows[i].article)&&!b.edits[i].summary&&!b.suggestions?.[i]?.summary) : [request.index];
  if(!indexes.length)return false;
  running.add(key);
  const work=async()=>{
    const cache=new Map<string,Suggestion>();
    for(const index of indexes){
      const title=b.rows[index].article.title;
      let item=cache.get(title);
      if(!item){
        try{
          if(!title.trim() || title.length>500) throw Error();
          item=checkedDraft(await generate(title,request.text),title,request.text);
        }catch{
          item={summary:'',model:'',source:request.text?'text':'title'};
        }
        cache.set(title,item);
      }
      if(!persist(index,item))break;
    }
  };
  queue=queue.then(work).catch(()=>console.error('[press-monitor] cannot persist summaries')).finally(()=>running.delete(key));
  return true;
}
