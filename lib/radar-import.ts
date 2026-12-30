// Native, read-only projection of the public Business Radar article list.
// https://github.com/businessradar/businessradar-sdk-typescript/blob/main/src/resources/news/articles/articles.ts
// https://github.com/businessradar/businessradar-sdk-typescript/blob/main/src/core/pagination.ts
export const radarMaxBytes = 5_000_000;
export const radarLabels = {risk_confirmed:'위험 확인',no_risk:'위험 없음',false_positive:'오탐'} as const;
export type RadarDecision = keyof typeof radarLabels;
type Category = {path:string; priority:number|null; material:boolean};
type Company = {name:string; country:string; categories:Category[]; via:number|null};
export type RadarArticle = {
  id:string; title:string; source:string; at:number; url:string;
  clustered:boolean; links:string[]; categories:Category[]; companies:Company[];
};
export type RadarFilters = {company:string; category:string; material:boolean; status:''|'pending'|RadarDecision};

function invalid():never {throw Error('기사 목록 형식을 확인하세요. 제목, 매체, 발행 시각과 분류 항목이 필요합니다.');}
function record(value:unknown):Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string,unknown>;
}
function list(value:unknown, max:number) {
  if (!Array.isArray(value)) invalid();
  if (value.length > max) throw Error('한 번에 읽을 수 있는 항목 수를 넘었습니다. 페이지를 나눠 주세요.');
  return value as unknown[];
}
function text(value:unknown,max:number) {
  if (typeof value !== 'string' || !value.trim() || value.length>max || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value)) invalid();
  return value.trim();
}
function link(value:unknown) {
  if (typeof value !== 'string' || value.length>4096 || !/^https?:\/\//i.test(value)) return '';
  try {
    const url = new URL(value);
    if (url.username || url.password ||
      [...url.searchParams.keys()].some(key => /token|secret|password|api[-_]?key|authorization/i.test(key))) return '';
    return url.href;
  } catch { return ''; }
}
// external_id is optional. Never substitute a company ID, customer reference or URL.
function articleId(value:unknown) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(value) &&
    !/^(?:bearer[-_]|sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-)/i.test(value) ? value : '';
}

export function readRadarImport(raw:string) {
  if (raw.length>radarMaxBytes || new TextEncoder().encode(raw).length>radarMaxBytes) throw Error('5MB 이하의 JSON 파일을 선택하세요.');
  let parsed:unknown;
  try { parsed = JSON.parse(raw.replace(/^\uFEFF/,'')); }
  catch { throw Error('JSON을 읽을 수 없습니다. 파일 형식을 확인하세요.'); }
  const array = Array.isArray(parsed) ? parsed : null;
  const pageList = !array || (array.length>0 && Object.hasOwn(record(array[0]),'results'));
  const pages = pageList ? list(array ?? [parsed],50).map(record) : [];
  const input = pageList ? pages.flatMap(page => list(page.results,500)) : list(parsed,500);
  if (!input.length || input.length>500) throw Error('기사 1~500건이 포함된 파일을 선택하세요.');
  const last = pages.at(-1);
  const partial = !!last?.next_key || pages.some(p => typeof p.total_results === 'number' && p.total_results>input.length);
  let remaining = 8000;
  function categories(value:unknown, parent='', depth=0):Category[] {
    const result:Category[] = [];
    for (const row of list(value,80)) {
      if (depth>=6 || --remaining<0) throw Error('분류 단계나 항목 수가 너무 많습니다. 더 작은 목록을 선택하세요.');
      const item = record(row);
      const path = parent+text(item.name,120);
      const priority = item.priority ?? null;
      if (typeof item.is_material !== 'boolean' ||
          (priority !== null && (typeof priority !== 'number' || !Number.isFinite(priority)))) invalid();
      result.push({path,priority,material:item.is_material});
      if (item.sub_categories !== undefined) result.push(...categories(item.sub_categories,path+' › ',depth+1));
    }
    return result;
  }

  const articles:RadarArticle[] = [];
  const ids = new Map<string,RadarArticle>();
  for (const value of input) {
    const a = record(value);
    const published = text(a.publication_datetime,50);
    const at = Date.parse(published);
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/i.test(published) ||
      !Number.isFinite(at) || new Date(published.slice(0,10)).toISOString().slice(0,10) !== published.slice(0,10)) invalid();
    const source = record(a.source);
    const subs = list(a.sub_articles ?? [],100).map(record);
    if (a.is_clustered !== undefined && typeof a.is_clustered !== 'boolean') invalid();
    const companies = list(a.company_articles,80).map(row => {
      if (--remaining<0) throw Error('회사 수가 너무 많습니다. 더 작은 목록을 선택하세요.');
      const relation = record(row), company = record(relation.company);
      const via = relation.via_sub_article;
      if (via != null && typeof via !== 'string') invalid();
      return {
        name:text(company.name,240), country:company.country ? text(company.country,3) : '',
        via:via ? subs.findIndex(sub => sub.external_id===via || sub.url===via) : null,
        categories:categories(relation.categories),
      };
    });
    const article:RadarArticle = {
      id:articleId(a.external_id), title:text(a.title || a.title_en,1200),
      source:text(source.name || source.domain,240), at, url:link(a.url),
      clustered:a.is_clustered===true, links:subs.map(sub => link(sub.url)),
      categories:categories(a.categories), companies,
    };
    const previous = ids.get(article.id);
    if (previous) {
      if (JSON.stringify(previous)!==JSON.stringify(article)) throw Error('같은 기사 ID에 서로 다른 정보가 있습니다. 해당 페이지를 따로 확인하세요.');
      continue;
    }
    if (article.id) ids.set(article.id,article);
    articles.push(article);
  }
  return {articles,partial,duplicates:input.length-articles.length};
}

const normalized = (s:string) => s.normalize('NFKC').trim().toLowerCase();
export function radarMatches(article:RadarArticle, f:RadarFilters, decision?:RadarDecision) {
  if (f.status && (f.status==='pending' ? !!decision || !article.id : f.status!==decision)) return false;
  const company = normalized(f.company), category = normalized(f.category);
  // Conditions must belong to the same company and category.
  const matches = (items:Category[]) => (!category && !f.material) ||
    items.some(c => (!f.material || c.material) && normalized(c.path).includes(category));
  return (!company && matches(article.categories)) ||
    article.companies.some(c => normalized(c.name).includes(company) && matches(c.categories));
}

export function radarFeedback(articles:RadarArticle[], decisions:ReadonlyMap<string,RadarDecision>) {
  return articles.flatMap(({id}) => {
    const type = decisions.get(id);
    return id && articleId(id) && type && Object.hasOwn(radarLabels,type) ? [{article:id,feedback_type:type}] : [];
  });
}
