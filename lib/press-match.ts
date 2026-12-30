import type { Article } from './foreign-monitor';
import { normalize } from './foreign-monitor';

// Versions are saved with each decision so an operator can reproduce a shortlist.
export const screeningVersion = 'press-1';
export type Criteria = {
  name: string;
  keywords: string[];
  context?: string[];
  topics: string[];
  exclusions: string[];
  alerts: string[];
};
export const choices = {include:'관련', priority:'긴급', exclude:'무관', follow:'유사 보도 추적', mute:'유사 보도 줄이기', reset:'판정 취소'} as const;
export type Choice = keyof typeof choices;
export type Decision = { choice: Choice; at: string; reviewer: string; reason: string };
export type Match = {
  kind: 'candidate' | 'review' | 'exclude';
  hit: string; against: string; urgent: string; similarity: number | null;
  context?: string; topic: string; learned: string; tone: string;
};
export type Screened = {
  article: Article; match: Match; at: string; model: string; rule: string; decisions: Decision[];
};
export type Scan = {
  at: string; model: string; input: number; matched: number; excluded: number; partial: boolean;
  feeds: {source:string;country:string;status:string;count:number;checkedAt?:string;newestAt?:string|null}[];
};
export type Watch = {
  id: string; criteria: Criteria; auto: boolean; input: 'rss'|'news'|'kr'|'kr-news'; revision: number;
  rows: Screened[]; scan?: Scan; error?: string; running?: boolean; lastAttempt?: string;
  trimmed?: boolean;
};
export type Corpus = Map<string, number[]>;
export const toneAnchors = [
  'The public welcomed this successful policy and praised the improvements.',
  'The project attracted criticism over serious failures, safety risks and scandal.',
  'Officials announced a schedule and provided a routine information update.',
];

const koreanTone = [
  '시민들이 정책의 성과와 서비스 개선에 환영과 긍정적인 평가를 보냈다.',
  '특혜 논란과 안전사고, 부실 대응을 두고 주민들의 비판과 반발이 커졌다.',
  '지자체가 행사 일정과 신청 방법을 안내했다.',
];
export const domesticVersion='kr-1';

export function parseCriteria(value: unknown): Criteria {
  const v = value as Criteria;
  if (!v || typeof v.name !== 'string' || !v.name.trim() || v.name.length>80) throw Error('프로필 이름을 80자 이내로 입력하세요.');
  function list(lines: string[], maxItems:number, maxLength = 80) {
    if (!Array.isArray(lines) || lines.length>maxItems ||
        lines.some(t=>typeof t!=='string' || !t.trim() || t.length>maxLength || /[\u0000-\u001f]/.test(t)))
      throw Error('입력 한도는 항목당 '+maxLength+'자, 목록당 '+maxItems+'개입니다.');
    return [...new Set(lines.map(t=>t.trim()))];
  }
  const keywords=list(v.keywords,60), topics=list(v.topics,12,300);
  if (!keywords.length && !topics.length) throw Error('검색어나 관심 주제를 한 개 이상 입력하세요.');
  const regional=v.context===undefined?{}:{context:list(v.context,40)};
  if(regional.context?.length && !keywords.length) throw Error('지역 단서를 사용하려면 기관명이나 검색어를 입력하세요.');
  return {name:v.name.trim(),keywords,...regional,topics,exclusions:list(v.exclusions,40),alerts:list(v.alerts,40)};
}
export function articleText(article: Article) {
  return [article.title, article.snippet].filter(Boolean).join(' ').slice(0,1000);
}
const fold = (s:string) => normalize(s).replace(/\s+/g,' ');
function termIn(text:string, term:string, domestic:boolean) {
  const word=fold(term);
  if (!word) return false;
  if(domestic && /^[가-힣 ]+$/.test(word)) {
    // Allow Korean spacing variants while avoiding e.g. 군포 inside 육군포병.
    const pattern=word.replaceAll(' ','').split('').join('\\s*');
    return new RegExp('(?:^|[^가-힣]|경기|경기도)'+pattern,'u').test(text);
  }
  // Avoid matches such as US in "industry", while allowing attached Korean particles.
  const boundary = /^[a-z0-9]{1,4}$/.test(word);
  if (!boundary) return text.includes(word);
  return new RegExp('(?:^|[^a-z0-9])'+word+'(?:$|[^a-z0-9])').test(text);
}
export function dot(left:number[],right:number[]) {
  if (!left.length || left.length!==right.length) throw Error('벡터 크기를 확인하세요.');
  let s=0;
  for(let i=0;i<left.length;i++) s+=left[i]*right[i];
  return Math.max(-1,Math.min(1,s));
}
export const lastChoice = (r: Screened) => r.decisions.at(-1)?.choice || 'reset';
export function selectedRow(r: Screened) {
  return ['include','priority','follow'].includes(lastChoice(r));
}
export function feedback(rows: Screened[]) {
  return rows.filter(r=>semanticInput(r.article)&&['mute','follow'].includes(lastChoice(r)))
    .sort((a,b)=>b.decisions.at(-1)!.at.localeCompare(a.decisions.at(-1)!.at)).slice(0,20);
}
// Keep the Hankook Ilbo feed out of model inference and example matching.
const semanticInput=(article:Article)=>article.source!=='한국일보' &&
  !/^https?:\/\/(?:[a-z0-9-]+\.)*hankookilbo\.com(?:[/:]|$)/i.test(article.url);
export function screeningTexts(criteria:Criteria, articles: Article[], previous: Screened[]) {
  return [...new Set([...criteria.topics,...(criteria.context?koreanTone:toneAnchors),...feedback(previous).map(r=>articleText(r.article)),...articles.filter(semanticInput).map(articleText)])];
}

export function screen(criteria: Criteria, article: Article, vectors: Corpus, previous: Screened[]=[]): Match {
  const text=fold(articleText(article));
  const find=(terms:string[],location=false)=>terms.find(term=>termIn(text,term,location&&!!criteria.context)) || '';
  const hit=find(criteria.keywords,true), against=find(criteria.exclusions), urgent=find(criteria.alerts);
  const context=find(criteria.context||[],true);
  const vector=semanticInput(article)?vectors.get(articleText(article)):undefined;
  const score=(key:string)=> {
    const other=vectors.get(key);
    return other && vector ? dot(vector,other) : null;
  };
  let similarity:number|null=null,topic='',learned='',tone='미판정';
  for (const t of criteria.topics) {
    const sim=score(t);
    if (sim!==null && (similarity===null || sim>similarity)) { similarity=sim; topic=t; }
  }
  // Closest explicit example can adjust priority, never auto-approve a story.
  let closest=0.72;
  for (const row of feedback(previous)) {
    if (row.article.url===article.url) continue;
    const sim=score(articleText(row.article));
    if (sim!==null && sim>closest) { closest=sim; learned=lastChoice(row); }
  }
  const [positive,negative,neutral]=(criteria.context?koreanTone:toneAnchors).map(score);
  if (positive!==null && negative!==null && neutral!==null) {
    if (negative>0.32 && negative>Math.max(positive,neutral)+0.06) tone='부정 가능성';
    else if (positive>0.32 && positive>Math.max(negative,neutral)+0.06) tone='긍정 가능성';
    else tone='판정 유보';
  }
  const related = !!hit || learned==='follow' || (similarity!==null && similarity>=0.56);
  const uncertain = similarity!==null && similarity>=0.39;
  let kind: Match['kind'] = related?'candidate':uncertain?'review':'exclude';
  // A theme alone cannot locate a municipal story. A contextual signal
  // can put it in review, but cannot approve it on the operator's behalf.
  if(criteria.context?.length && !hit && learned!=='follow') {
    kind=context ? 'review' : 'exclude';
  }
  if(against || learned==='mute') kind=urgent && (criteria.context ? kind!=='exclude' : related) ? 'review' : 'exclude';
  // A risk word alone, such as "criticism", cannot make an unrelated story urgent.
  return {kind,hit,...(context?{context}:{}),against,urgent:kind==='exclude'?'':urgent,similarity,topic,learned,tone};
}
export function scoreRows(criteria: Criteria, articles:Article[], vectors:Corpus, model:string, history:Screened[], at:string): Screened[] {
  return articles.map(article=>({
    article, match:screen(criteria,article,vectors,history),model:semanticInput(article)?model:'keyword-only',
    at,rule:criteria.context?domesticVersion:screeningVersion,decisions:[],
  }));
}

function csvCell(v:string) {
  let clean=v.replace(/[\x00-\x1f\x7f]/g,' ');
  if (/^[\s\u200b-\u200f\u202a-\u202e]*[=+@-]/u.test(clean.normalize('NFKC'))) clean="'"+clean;
  return '"'+clean.replaceAll('"','""')+'"';
}
export function evidenceCsv(watch:Watch) {
  const table=[['내부 검수용','프로필','버전','선별 UTC','모델','규칙','매체','링크','추천','검색어','지역·정책 단서','주제','코사인 유사도','제외어','주의어','유사 사례','논조 추정','판정 UTC','검수자','판정','사유']];
  for(const row of watch.rows) {
    const m=row.match;
    for(const d of row.decisions.length?row.decisions:[null]) {
      table.push(['선별 근거',watch.criteria.name,String(watch.revision),row.at,row.model,row.rule,row.article.source,row.article.url,
        m.kind,m.hit,m.context||'',m.topic,m.similarity?.toFixed(4)??'',m.against,m.urgent,m.learned,m.tone,
        d?.at??'',d?.reviewer??'',d?choices[d.choice]:'미검수',d?.reason??'']);
    }
  }
  return '\uFEFF'+table.map(line=>line.map(csvCell).join(',')).join('\r\n');
}
