import { isKorea, knownCountry, normalize } from './foreign-monitor';
import { canonicalArticleUrl, groupForeignStories } from './foreign-stories';
import type { AnalysisHit } from './press-analysis';

export const policyViews = {
  included:'비교 대상', confirmed:'관련 확정', candidate:'검토 후보', rejected:'제외 이력',
} as const;
export type PolicyView = keyof typeof policyViews;
export const toneLabels = {
  positive:'긍정 가능성', negative:'부정 가능성', mixed:'긍정·부정 혼재', undecided:'판정 유보', unknown:'미분석',
} as const;
type Tone = keyof typeof toneLabels;

const korean = new Intl.DisplayNames('ko', {type:'region',fallback:'none'});
const aliases = new Map([['usa','US'],['uk','GB'],['united states of america','US'],['turkey','TR']]);
// ICU may return the same display name for an old code and its replacement, such as FX and FR.
const nonCountries = new Set('ZZ EU UN EZ AN DD DY FX HV BU CS SU TP UK VD NH YD YU ZR RH'.split(' '));
let indexed = false;

// Feeds use country codes, while older DB entries may use English or Korean country names.
export function publisherCountry(country:string) {
  const raw = normalize(country);
  if (isKorea(raw)) return 'KR';
  if (!knownCountry(raw)) return '';
  if (aliases.has(raw)) return aliases.get(raw)!;
  if (/^[a-z]{2}$/.test(raw)) {
    const code = raw.toUpperCase();
    return !nonCountries.has(code) && korean.of(code) ? code : '';
  }
  if (!indexed) {
    const english = new Intl.DisplayNames('en',{type:'region',fallback:'none'});
    for (let i=0; i<26*26; i++) {
      const code = String.fromCharCode(65 + Math.floor(i/26),65 + i%26);
      if (nonCountries.has(code) || !korean.of(code)) continue;
      for (const name of [english.of(code),korean.of(code)]) {
        if (name) aliases.set(normalize(name),code);
      }
    }
    indexed = true;
  }
  return aliases.get(raw) || '';
}

export function policyTone(hit:AnalysisHit):Tone {
  if (!hit.row.model || hit.row.model === 'keyword-only') return 'unknown';
  switch (hit.row.match.tone) {
    case '긍정 가능성': return 'positive';
    case '부정 가능성': return 'negative';
    case '판정 유보': return 'undecided';
    default: return 'unknown';
  }
}

function storyTone(members:AnalysisHit[]): Tone {
  const tones = new Set(members.map(policyTone));
  if (tones.has('negative') && tones.has('positive')) return 'mixed';
  if (tones.has('negative')) return 'negative';
  if (tones.has('positive')) return 'positive';
  return tones.has('undecided') ? 'undecided' : 'unknown';
}

function aggregate(code:string, hits:AnalysisHit[]) {
  const publishers = new Set(hits.map(h=>normalize(h.row.article.source).replace(/\s+/g,' ')).filter(Boolean));
  const tones = {positive:0,negative:0,mixed:0,undecided:0,unknown:0};
  const stories = groupForeignStories(hits.map((hit,rank)=>({...hit.row.article,rank,hit})))
    .map(group=>{
      const members = [...group.members].sort((a,b)=>a.rank-b.rank);
      const evidence = members.map(m=>m.hit);
      const tone = storyTone(evidence);
      tones[tone]++;
      return {rank:members[0].rank, tone, evidence};
    }).sort((a,b)=>a.rank-b.rank);
  return {
    code, name:code ? korean.of(code) || code : '소재국 미확인',
    sources:publishers.size, articles:hits.length, confirmed:hits.filter(h=>h.relevant==='confirmed').length,
    stories, tones, assessed:stories.length-tones.unknown,
  };
}

export function policyCoverage(hits:readonly AnalysisHit[], view:PolicyView='included') {
  const counts = {included:0, confirmed:0, candidate:0, rejected:0};
  const buckets = new Map<string,AnalysisHit[]>();
  const seen = new Set<string>();
  const rejected:AnalysisHit[]=[];
  let domestic=0, foreign=0, unknown=0;
  for (const hit of hits) {
    // The server ranks and coalesces URLs before sending results. Preserve its first occurrence.
    const key = canonicalArticleUrl(hit.row.article.url);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    counts[hit.relevant]++;
    if (hit.relevant==='rejected') { rejected.push(hit); continue; }
    counts.included++;
    if (view!=='included' && hit.relevant!==view) continue;
    const code = publisherCountry(hit.row.article.sourceCountry);
    if (code==='KR') domestic++;
    else if (code) foreign++;
    else unknown++;
    if (!buckets.has(code)) buckets.set(code,[]);
    buckets.get(code)!.push(hit);
  }
  const order=(code:string)=>code==='KR'?0:code?1:2;
  const countries=[...buckets].map(([code,items])=>aggregate(code,items)).sort((a,b)=>
    order(a.code)-order(b.code) || b.articles-a.articles || a.code.localeCompare(b.code));
  return {counts, view, countries, rejected, domestic, foreign, unknown};
}

export type PolicyCoverageData = ReturnType<typeof policyCoverage>;

function cell(value:string|number) {
  let text = String(value).replace(/[\x00-\x1f\x7f]/g,' ');
  if (/^[\s\u200b-\u200f\u202a-\u202e]*[=+@-]/u.test(text.normalize('NFKC'))) text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
}

export function policyCoverageCsv(data:PolicyCoverageData, demo:boolean, topic='') {
  const table:(string|number)[][] = [[
    '자료','정책 주제','포함 범위','매체 소재국','국가 코드','매체명 수','기사 수','관련 확정','검토 후보',
    '기사군','논조 분석 기사군','긍정 가능성','부정 가능성','긍정·부정 혼재','판정 유보','미분석',
  ]];
  for (const c of data.countries) table.push([
    demo?'가상 예시':'내부 분석',topic,policyViews[data.view],c.name,c.code,c.sources,c.articles,c.confirmed,
    c.articles-c.confirmed,c.stories.length,c.assessed,c.tones.positive,c.tones.negative,c.tones.mixed,c.tones.undecided,c.tones.unknown,
  ]);
  return '\uFEFF'+table.map(row=>row.map(cell).join(',')).join('\r\n');
}
