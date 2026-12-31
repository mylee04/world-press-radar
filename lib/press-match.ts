import type { Article } from './foreign-monitor';
import { normalize } from './foreign-monitor';
import { canonicalArticleUrl } from './foreign-stories';

// Versions are saved with each decision so an operator can reproduce a shortlist.
export const screeningVersion = 'press-3';
export const releaseThreshold = 0.65;
export type Criteria = {
  name: string;
  keywords: string[];
  context?: string[];
  releasePhrases?: string[];
  anchors?: string[];
  ambiguous?: string[];
  topics: string[];
  exclusions: string[];
  alerts: string[];
};
export const choices = {include:'관련', priority:'긴급', exclude:'무관', follow:'유사 보도 추적', mute:'유사 보도 줄이기', reset:'판정 취소'} as const;
export type Choice = keyof typeof choices;
export type Decision = { choice: Choice; at: string; reviewer: string; reason: string };
export type Feedback = {
  support:number; oppose:number; closest:number;
  confidence:'low'|'medium'|'high'|'mixed';
  effect:'promote'|'demote'|'none';
};
export type Match = {
  kind: 'candidate' | 'review' | 'exclude';
  hit: string; against: string; urgent: string; similarity: number | null;
  context?: string; topic: string; learned: string; tone: string;
  feedback?: Feedback;
  release?: {phrase:string; similarity:number; anchor:string};
  ambiguous?: string;
  anchor?: string;
};
export type Screened = {
  article: Article; match: Match; at: string; model: string; rule: string; decisions: Decision[];
};
export type Scan = {
  at: string; model: string; input: number; matched: number; excluded: number; partial: boolean;
  fresh?:number;
  feeds: {source:string;country:string;status:string;count:number;retried?:boolean;checkedAt?:string;newestAt?:string|null;cursor?:string;overflow?:number;gap?:boolean}[];
};
export type Watch = {
  id: string; criteria: Criteria; auto: boolean; input: 'rss'|'news'|'kr'|'kr-news'; revision: number;
  rows: Screened[]; scan?: Scan; error?: string; running?: boolean; lastAttempt?: string;
  trimmed?: boolean; riskSummary?: {pending:number; dismissed:string[]};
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
export const domesticVersion='kr-4';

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
  const releasePhrases=v.releasePhrases===undefined?[]:list(v.releasePhrases,12,300);
  const anchors=v.anchors===undefined?[]:list(v.anchors,40);
  const ambiguous=v.ambiguous===undefined?[]:list(v.ambiguous,40);
  if (!keywords.length && !topics.length && !(releasePhrases.length && anchors.length))
    throw Error('검색어, 관심 주제 또는 보도자료 문구와 기관·사업명 단서를 입력하세요.');
  if(releasePhrases.length&&!anchors.length&&!keywords.length)
    throw Error('보도자료를 비교하려면 기관·사업명 단서 또는 검색어가 필요합니다.');
  const regional=v.context===undefined?{}:{context:list(v.context,40)};
  if(regional.context?.length && !keywords.length) throw Error('지역 단서를 사용하려면 기관명이나 검색어를 입력하세요.');
  return {name:v.name.trim(),keywords,...regional,topics,exclusions:list(v.exclusions,40),alerts:list(v.alerts,40),
    ...(releasePhrases.length?{releasePhrases}:{}),...(anchors.length?{anchors}:{}),...(ambiguous.length?{ambiguous}:{})};
}
export function articleText(article: Article) {
  return [article.title, article.snippet].filter(Boolean).join(' ').slice(0,1000);
}
const fold = (s:string) => normalize(s).replace(/\s+/g,' ');
// Only interpolate Hangul syllables into regular expressions. Keep the left
// boundary so a name cannot be inferred from the end of a different name.
export function koreanNamePattern(word:string) {
  if (!/^[가-힣 ]+$/.test(word) || !word.trim()) return;
  return '(?:^|[^가-힣]|경기|경기도)'+word.replaceAll(' ','').split('').join('\\s*');
}
function termIn(text:string, term:string, domestic:boolean) {
  const word=fold(term);
  if (!word) return false;
  const korean=domestic && koreanNamePattern(word);
  if(korean) return new RegExp(korean,'u').test(text);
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
// Keep the Hankook Ilbo feed out of model inference and example matching.
export function semanticInput(article:Pick<Article,'source'|'url'>) {
  if (normalize(article.source).replace(/\s/g,'')==='한국일보') return false;
  if (!article.url) return true; // Title-only API inputs have no link.
  try { return !/(^|\.)hankookilbo\.com\.?$/i.test(new URL(article.url).hostname); }
  catch { return false; }
}
export const feedbackLimits = { explicit:20, ordinary:40, similarity:0.72 };
const explicit = (choice:Choice)=>choice==='follow'||choice==='mute';
const urlKey = (a:Article)=>canonicalArticleUrl(a.url).split('#')[0];
export function feedback(rows: Screened[]) {
  const seen=new Set<string>();
  const counts={explicit:0,ordinary:0};
  return rows.filter(r=>r.decisions.length)
    .sort((a,b)=>b.decisions.at(-1)!.at.localeCompare(a.decisions.at(-1)!.at))
    .filter(r=>{
      const key=urlKey(r.article), choice=lastChoice(r);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      if (choice==='reset' || r.model==='keyword-only' || !semanticInput(r.article)) return false;
      const group=explicit(choice)?'explicit':'ordinary';
      return ++counts[group]<=feedbackLimits[group];
    });
}

function examples(rows:Screened[]) {
  return feedback(rows).map(r=>({
    url:urlKey(r.article), title:fold(r.article.title), text:articleText(r.article), choice:lastChoice(r),
  }));
}

// Use the current profile's prior judgments only. Duplicate headlines cannot
// manufacture consensus. When similarly worded reports disagree, abstain.
function neighbors(article:Article, prior:ReturnType<typeof examples>, score:(key:string)=>number|null):{learned:string;signal?:Feedback} {
  const url=urlKey(article), title=fold(article.title);
  const support=new Set<string>(), oppose=new Set<string>();
  const strong=new Set<string>();
  let closest=0, follow=0, mute=0, explicitClosest=0;
  for (const item of prior) {
    if (item.url===url) continue;
    const sim=score(item.text);
    if (sim===null || sim<=feedbackLimits.similarity) continue;
    if (explicit(item.choice)) {
      if (item.choice==='follow') follow++;
      else mute++;
      explicitClosest=Math.max(explicitClosest,sim);
    } else if (item.title!==title) {
      (item.choice==='exclude'?oppose:support).add(item.title);
      if (sim>=0.82) strong.add(item.title);
      closest=Math.max(closest,sim);
    }
  }
  if (follow || mute) {
    if (!follow || !mute) return { learned: follow?'follow':'mute' };
    return {learned:'',signal:{support:follow,oppose:mute,closest:explicitClosest,confidence:'mixed',effect:'none'}};
  }
  const count=support.size+oppose.size;
  if (!count) return {learned:''};
  const signal:Feedback={
    support:support.size, oppose:oppose.size, closest, effect:'none',
    confidence:support.size && oppose.size?'mixed':count<2?'low':strong.size>=3?'high':'medium',
  };
  return {learned:'',signal};
}

export function feedbackReason(f:Feedback) {
  const label={low:'근거 부족',medium:'근거 보통',high:'근거 강함',mixed:'판정 엇갈림'}[f.confidence];
  const effect={promote:'상향',demote:'하향',none:'유지'}[f.effect];
  return '유사 판정 · 관련 '+f.support+'건 / 무관 '+f.oppose+'건 · 최고 유사도 '+f.closest.toFixed(2)+' · '+label+' · '+effect;
}

export function feedbackSummary(rows:Screened[]) {
  const samples=feedback(rows);
  const count=(choice:Choice)=>samples.filter(r=>lastChoice(r)===choice).length;
  // Compare saved recommendations to the latest verdict. Never re-score the
  // evaluated item against its own decision or report system-wide accuracy.
  function outcomes(effect:'promote'|'demote') {
    const adjusted=rows.filter(r=>r.match.feedback?.effect===effect);
    const reviewed=adjusted.filter(r=>lastChoice(r)!=='reset');
    return {total:adjusted.length, reviewed:reviewed.length,
      agreed:reviewed.filter(r=>selectedRow(r)===(effect==='promote')).length};
  }
  return {
    support:count('include')+count('priority'), oppose:count('exclude'), follow:count('follow'), mute:count('mute'),
    promote:outcomes('promote'), demote:outcomes('demote'),
    mixed:rows.filter(r=>r.match.feedback?.confidence==='mixed').length,
  };
}
export function screeningTexts(criteria:Criteria, articles: Article[], previous: Screened[]) {
  const allowed=articles.filter(semanticInput);
  if (!allowed.length) return [];
  return [...new Set([...criteria.topics,...(criteria.releasePhrases??[]),...(criteria.context?koreanTone:toneAnchors),...feedback(previous).map(r=>articleText(r.article)),...allowed.map(articleText)])];
}

const genericOffice=/^(?:도청|시청|군청|구청|도지사|시장|군수|구청장|[시도군구]의회|[시도군구]의원|[시도군구]내)$/;
const publicPartner=/(?:공사|공단|재단|진흥원|연구원|기술원|의료원|테크노파크|관리원|지원센터)$/;
function participatingPartner(text:string,term:string) {
  const word=fold(term).replaceAll(' ','');
  if (word.length<4 || !publicPartner.test(word)) return false;
  const name=koreanNamePattern(word);
  if (!name) return false;
  // A configured regional partner can be the subject, but a nearby location,
  // a past employer or a mention of another town is not proof of participation.
  return new RegExp(name+'(?:은|는|이|가|와|과|에서|의)?[ ,·]*(?:공동(?:으로)?|합동(?:으로)?)? *(?:주관|주최|참여|추진|시행|협력|후원|운영|업무 *협약|발표|개최)','u').test(text);
}

// Ignore only occurrences inside an ambiguous name. A separate mention or an
// explicitly configured longer name can still identify the institution.
function agencyTerms(criteria:Criteria,text:string){
  const domestic=!!criteria.context;
  const ambiguous=criteria.ambiguous?.filter(word=>termIn(text,word,domestic))??[];
  const find=(terms?:string[],accept?:(term:string)=>boolean)=>terms?.find(term=>{
    if(accept && !accept(term))return false;
    if(!termIn(text,term,domestic))return false;
    if(!ambiguous.length)return true;
    const needle=fold(term).replaceAll(' ','');
    let rest=text;
    for(const name of ambiguous){
      const word=fold(name);
      if(!word.replaceAll(' ','').includes(needle))continue;
      if(domestic && /^[가-힣 ]+$/.test(word)){
        const pattern=word.replaceAll(' ','').split('').join('\\s*');
        rest=rest.replace(new RegExp(pattern,'gu'),'#');
      }else rest=rest.replaceAll(word,'#');
    }
    return termIn(rest,term,domestic);
  })||'';
  const hit=find(criteria.keywords),anchor=find(criteria.anchors);
  // Generic offices can occur in any region. Preserve explicit keyword searches.
  let context=find(criteria.context,t=>!genericOffice.test(fold(t).replaceAll(' ','')));
  if(!context && anchor && criteria.context?.length) {
    if (find(criteria.context)) context=anchor;
    else context=find(criteria.anchors,t=>participatingPartner(text,t));
  }
  return {hit,context,anchor,ambiguous:hit?'':ambiguous[0]};
}

// When a headline omits the issuer, require a distinctive named site from the
// configured release and a second independent detail in addition to similarity.
// Only return terms from the profile. Do not persist article snippets.
function releaseSite(criteria:Criteria,phrase:string,text:string) {
  const source=fold(phrase);
  if(!agencyTerms(criteria,source).hit)return '';
  const terms=(source.match(/[가-힣]{3,}/gu)??[]).map(t=>t.replace(/(?:에서|으로|에게|까지|[을를은는가와과의에])$/u,''));
  const site=terms.find(t=>t.length>=5 && /(?:과학관|도서관|복지관|박물관|전시관|센터|학교|산업단지|교차로|터널|광장|공원|대교)$/u.test(t) && termIn(text,t,true));
  if(!site)return '';
  return terms.some(t=>t.length>=3 && !site.includes(t) && !t.includes(site) &&
    !/(?:사업|프로그램|지원|행사|참여|운영|한다|했다)$/u.test(t) && termIn(text,t,true))?site:'';
}

export function screen(criteria: Criteria, article: Article, vectors: Corpus, previous: Screened[]=[]): Match {
  return screenWithExamples(criteria,article,vectors,examples(previous));
}
function screenWithExamples(criteria: Criteria, article: Article, vectors: Corpus, prior:ReturnType<typeof examples>): Match {
  const text=fold(articleText(article));
  const find=(terms:string[])=>terms.find(term=>termIn(text,term,false)) || '';
  const against=find(criteria.exclusions), urgent=find(criteria.alerts);
  const {hit,context,anchor,ambiguous}=agencyTerms(criteria,text);
  const vector=semanticInput(article)?vectors.get(articleText(article)):undefined;
  const score=(key:string)=> {
    const other=vectors.get(key);
    return other && vector ? dot(vector,other) : null;
  };
  let similarity:number|null=null,topic='',tone='미판정';
  for (const t of criteria.topics) {
    const sim=score(t);
    if (sim!==null && (similarity===null || sim>similarity)) { similarity=sim; topic=t; }
  }
  let release:Match['release'];
  const support=anchor||hit||context;
  if(vector)for(const phrase of criteria.releasePhrases??[]){
    const sim=score(phrase);
    if(sim===null || sim<releaseThreshold || (release && sim<=release.similarity))continue;
    const evidence=support || (criteria.context?.length && !ambiguous && releaseSite(criteria,phrase,text));
    if(evidence)release={phrase,similarity:sim,anchor:evidence};
  }
  const {learned,signal}=vector && prior.length ? neighbors(article,prior,score) : {learned:'',signal:undefined};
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
  if(ambiguous)kind=anchor||context?'review':'exclude';
  if(release && kind==='exclude')kind='review';
  if(against || learned==='mute') kind=urgent && (criteria.context ? kind!=='exclude' : related) ? 'review' : 'exclude';
  // One step at most. Protect direct hits, warnings, exclusion rules and the
  // domestic location requirement. No decision is generated by this rule.
  if (signal && (signal.confidence==='medium'||signal.confidence==='high') && !against && !hit && !ambiguous) {
    if (signal.support && (!criteria.context?.length || context) && kind!=='candidate') {
      kind=kind==='exclude'?'review':'candidate';
      signal.effect='promote';
    } else if (signal.oppose && kind==='candidate' && !urgent) {
      kind='review';
      signal.effect='demote';
    }
  }
  // A risk word alone, such as "criticism", cannot make an unrelated story urgent.
  return {kind,hit,...(context?{context}:{}),against,urgent:kind==='exclude'?'':urgent,similarity,topic,learned,tone,
    ...(signal?{feedback:signal}:{}),...(release?{release}:{}),...(ambiguous?{ambiguous,anchor}:{})};
}
export function scoreRows(criteria: Criteria, articles:Article[], vectors:Corpus, model:string, history:Screened[], at:string): Screened[] {
  const prior=examples(history);
  return articles.map(article=>({
    article, match:screenWithExamples(criteria,article,vectors,prior),model:semanticInput(article)?model:'keyword-only',
    at,rule:criteria.context?domesticVersion:screeningVersion,decisions:[],
  }));
}

export function csvCell(v:string) {
  let clean=v.replace(/[\x00-\x1f\x7f]/g,' ');
  if (/^[\s\u200b-\u200f\u202a-\u202e]*[=+@-]/u.test(clean.normalize('NFKC'))) clean="'"+clean;
  return '"'+clean.replaceAll('"','""')+'"';
}
export function evidenceCsv(watch:Watch) {
  const table=[['내부 검수용','프로필','버전','선별 UTC','모델','규칙','매체','링크','추천','검색어','지역·정책 단서','주제','코사인 유사도','제외어','주의어','유사 사례','논조 추정','판정 UTC','검수자','판정','사유','유사 판정 근거','보도자료 문구','보도자료 유사도','식별 단서','모호한 표현']];
  for(const row of watch.rows) {
    const m=row.match;
    for(const d of row.decisions.length?row.decisions:[null]) {
      table.push(['선별 근거',watch.criteria.name,String(watch.revision),row.at,row.model,row.rule,row.article.source,row.article.url,
        m.kind,m.hit,m.context||'',m.topic,m.similarity?.toFixed(4)??'',m.against,m.urgent,m.learned,m.tone,
        d?.at??'',d?.reviewer??'',d?choices[d.choice]:'미검수',d?.reason??'',m.feedback?feedbackReason(m.feedback):'',
        m.release?.phrase??'',m.release?.similarity.toFixed(4)??'',m.release?.anchor||m.anchor||'',m.ambiguous||'']);
    }
  }
  return '\uFEFF'+table.map(line=>line.map(csvCell).join(',')).join('\r\n');
}
