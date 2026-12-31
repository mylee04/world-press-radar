import {expirePeriods, freezePeriod, type PeriodRecord} from './press-periods';
import type { PressAccess } from './press-access';
import { canonicalArticleUrl } from './foreign-stories';
import { normalize } from './foreign-monitor';
import { dot, koreanNamePattern, lastChoice, semanticInput, type Corpus, type Screened, type Watch } from './press-match';

export type Relevance='candidate'|'confirmed'|'rejected';
export type AnalysisHit={
  row:Screened; profile:string; profileId:string; score:number|null; terms:string[]; relevant:Relevance;
  reviewer?:string; reviewedAt?:number;
};
export type AnalysisReport={
  id:string;name:string;agency:string;kind:'release'|'policy';start:number;end:number;hits:AnalysisHit[];
};
export type Study=AnalysisReport & {
  message:string; aliases:string[]; profiles:string[]; created:number; revision:number;
  strictTerms?:boolean; limited?:boolean; scans:Record<string,number>; model?:string; fallback?:boolean;
};
export type StudyWatch=Watch & {studies?:Study[];periods?:PeriodRecord[]};
export type StudyProfile=Pick<Watch,'id'|'input'|'auto'|'running'|'trimmed'> & {
  name:string; at?:string; failed:boolean; partial:boolean; retained:number;
};
export type AnalysisBoard={access?:PressAccess;periods?:PeriodRecord[];profiles:StudyProfile[];studies:Study[];pending:string[];now:number};
export const dayMs=86400000;
const limit=100;
// Screening an entire feed yields many incidental neighbors. Exact local-language terms
// still qualify regardless of the embedding score, including keyword-only sources.
export const minimumSimilarity={policy:0.76,release:0.80};
function qualifies(s:Study,terms:string[],score:number|null) {
  return terms.length>0 || (!s.strictTerms && score!==null && score>=minimumSimilarity[s.kind]);
}

function field(value:unknown,max:number,optional=false){
  if(typeof value!=='string'||value.length>max||(!optional&&!value.trim())||/[\u0000-\u001f]/.test(value))
    throw Error('입력 내용과 글자 수를 확인하세요.');
  return value.trim();
}
export function createStudy(q:Record<string,unknown>,profiles:string[],now:number,id:string):Study{
  const {kind,start,end}=q;
  if(kind!=='release' && kind!=='policy')throw Error('분석 유형을 선택하세요.');
  if(!Array.isArray(q.profiles)||!q.profiles.length||q.profiles.length>10||
     q.profiles.some(p=>typeof p!=='string'||!profiles.includes(p)))throw Error('접근 가능한 자료를 선택하세요.');
  if(typeof start!=='number'||!Number.isSafeInteger(start)||typeof end!=='number'||!Number.isSafeInteger(end)||
    start>now||start<now-7*dayMs||end<=start||end-start>7*dayMs)
    throw Error('최근 7일 안에 시작하는 최대 7일 구간을 지정하세요.');
  if(!Array.isArray(q.aliases)||q.aliases.length>20)throw Error('일치 표현은 최대 20개입니다.');
  const aliases=[...new Set<string>(q.aliases.map(v=>field(v,100)))];
  if(aliases.some(v=>v.replace(/\s/g,'').length<2))throw Error('한 글자 표현은 제외하세요.');
  const name=field(q.name,160);
  if(name.length<3)throw Error('정책명 또는 보도자료 제목을 세 글자 이상 입력하세요.');
  return {id,kind,name,agency:field(q.agency??'',80,kind==='policy'),message:field(q.message??'',400,true),
    start,end,aliases,strictTerms:q.strictTerms===true,profiles:[...new Set<string>(q.profiles)],created:now,revision:1,scans:{},hits:[]};
}
export function studiesFor(watches:StudyWatch[]){
  return watches.flatMap(w=>w.studies??[]).sort((a,b)=>b.created-a.created);
}
export function pruneStudies(all:StudyWatch[],now:number){
  let changed=expirePeriods(all,now);
  const ids=new Set(all.map(w=>w.id));
  for(const w of all){
    if(!w.studies?.length)continue;
    const before=w.studies.length;
    w.studies=w.studies.filter(s=>{
      if(!s.profiles.every(id=>ids.has(id)))return false;
      if(s.end>now-7*dayMs)return true;
      freezePeriod(w,s,s.hits,true);
      return false;
    });
    if(before!==w.studies.length)changed=true;
    for(const s of w.studies){
      // Re-evaluate provisional matches from earlier versions without discarding any human judgment.
      const current=s.hits.filter(h=>h.reviewedAt||h.relevant!=='candidate'||qualifies(s,h.terms,h.score));
      if(current.length!==s.hits.length){s.hits=current;changed=true;}
      const n=s.hits.length;
      const expired=s.hits.filter(h=>Date.parse(h.row.at)<=now-7*dayMs);
      if(expired.length)freezePeriod(w,s,expired,false);
      s.hits=s.hits.filter(h=>Date.parse(h.row.at)>now-7*dayMs);
      if(n!==s.hits.length){s.limited=true;changed=true;}
    }
  }
  return changed;
}
export function queries(s:Study){return s.message?[s.name,s.message]:[s.name];}
export const useTitle=(r:Screened)=>r.model!=='keyword-only'&&semanticInput(r.article);
export const acceptable=(r:Screened)=>!['mute','exclude'].includes(lastChoice(r));
export const articleKey=(r:Screened)=>canonicalArticleUrl(r.article.url);
const letters=/[\p{L}\p{N}]/u;
function mentions(title:string,term:string){
  const text=normalize(title).replace(/\s+/g,' ');
  const query=normalize(term).replace(/\s+/g,' ');
  const korean=koreanNamePattern(query);
  if(korean)return new RegExp(korean,'u').test(text);
  let i=text.indexOf(query);
  while(i>=0){
    const next=text[i+query.length]??'';
    const before=text[i-1]??'';
    if((!letters.test(before)||!/[a-z0-9]/.test(query[0]))&&
      (!letters.test(next)||!/[a-z0-9]/.test(query.at(-1)!)))return true;
    i=text.indexOf(query,i+1);
  }
  return false;
}
export function hitFor(s:Study,w:Pick<Watch,'id'|'criteria'>,r:Screened,vectors:Corpus,now:number):AnalysisHit|undefined{
  const time=Date.parse(r.article.publicationDatetime);
  if(!s.profiles.includes(w.id)||!acceptable(r)||!articleKey(r)||!(time>=s.start&&time<s.end&&time<=now&&time>now-7*dayMs))return;
  const title=r.article.title;
  const terms=[...new Set([s.name,...s.aliases])].filter(t=>mentions(title,t));
  const vector=useTitle(r)?vectors.get(title):undefined;
  let score:number|null=null;
  if(vector)for(const text of queries(s)){
    const query=vectors.get(text);
    if(query)score=Math.max(score??-1,dot(vector,query));
  }
  if(!qualifies(s,terms,score))return;
  // Store only the evidence required for this separate review. Do not duplicate operator notes.
  const row:Screened={...r,decisions:[],article:{...r.article,snippet:''},match:{
    kind:'review',tone:r.match.tone,against:'',topic:'',hit:'',urgent:'',learned:'',similarity:null
  }};
  return {row,profile:w.criteria.name,profileId:w.id,score,terms,relevant:'candidate'};
}
const rank=(h:AnalysisHit)=>Number(h.relevant!=='candidate')*10+Number(!!h.terms.length)*2+(h.score??0);
export function collectStudy(s:Study,w:Watch,rows:Screened[],vectors:Corpus,now:number,scan?:number){
  if(!s.profiles.includes(w.id))return;
  if(scan!==undefined)s.scans[w.id]=scan;
  const keep=new Map(s.hits.map(h=>[articleKey(h.row),h]));
  for(const row of rows){
    const h=hitFor(s,w,row,vectors,now);
    if(!h)continue;
    const key=articleKey(row);
    const previous=keep.get(key);
    if(previous){
      if(previous.row.article.title!==row.article.title || previous.row.article.publicationDatetime!==row.article.publicationDatetime){
        if(Date.parse(previous.row.at)>=Date.parse(row.at))continue;
      }else{
        if(previous.relevant!=='candidate'||rank(previous)>=rank(h))continue;
      }
      h.row.at=previous.row.at;
    }
    keep.set(key,h);
  }
  if(keep.size>limit)s.limited=true;
  s.hits=[...keep.values()].sort((a,b)=>rank(b)-rank(a)||
    b.row.article.publicationDatetime.localeCompare(a.row.article.publicationDatetime)).slice(0,limit);
}

export function decideStudy(s:Study,q:Record<string,unknown>,now:number){
  if(q.revision!==s.revision)throw Error('다른 검수 내역이 있습니다. 새로고침해 주세요.');
  const hit=s.hits.find(h=>h.row.article.url===q.url && h.row.article.title===q.title&&h.row.at===q.at);
  if(!hit)throw Error('후보 기사를 다시 확인하세요.');
  if(q.result!=='candidate'&&q.result!=='confirmed'&&q.result!=='rejected')throw Error('판정을 선택하세요.');
  hit.reviewer=field(q.reviewer,50);
  hit.reviewedAt=now;
  hit.relevant=q.result;
  s.revision++;
}
