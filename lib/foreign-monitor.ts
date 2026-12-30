import { inferArticleLanguage } from './foreign-language';
import { groupForeignStories } from './foreign-stories';

export const seoulTerms = 'Seoul, 서울, ソウル, 首尔, 首爾, Séoul, Seúl, โซล, Xơ-un, Сеул';
export const koreaTerms = 'South Korea, Republic of Korea, 대한민국, 한국, 韓国, 韩国, 韓國, Corée du Sud, Corea del Sur, Südkorea, เกาหลีใต้, Hàn Quốc, Korea Selatan, Южная Корея';
export const languageNames: Record<string, string> = {
  und: '미확인', en: '영어', zh: '중국어', ja: '일본어', es: '스페인어', fr: '프랑스어',
  de: '독일어', th: '태국어', vi: '베트남어', ms: '말레이어', id: '인도네시아어',
  ko: '한국어', ru: '러시아어', pt: '포르투갈어', ar: '아랍어', it: '이탈리아어',
};
export const kst = (date: number) => new Date(date + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
export const today = () => kst(Date.now()).slice(0, 10);
export const normalize = (s: string) => s.normalize('NFKC').toLowerCase().trim();
export const terms = (s: string) => [...new Set(s.split(/[,，\n]/).map(t => t.trim()).filter(Boolean))];
export const isKorea = (country: string) => /^(kr|kor|대한민국|한국|korea|south korea|republic of korea|korea,? (republic of|south))$/i.test(country.trim());
export function knownCountry(country: string) {
  return !!country.trim() && !/^(unknown|global|n\/?a|other|미확인|기타|세계|국가 미상|-+)$/i.test(country.trim());
}
export type Article = {
  title: string;
  url: string;
  snippet: string;
  country: string;
  sourceCountry: string;
  source: string;
  language: string;
  publicationDatetime: string;
};
export type Review = {
  publisher: string;
  lang: string;
  summary: string;
  reviewer: string;
  basis: string;
  rights: boolean;
  urgent: boolean;
  approvedAt: string;
};
export type Entry = {
  article: Article;
  hint: ReturnType<typeof inferArticleLanguage>;
  review: Review;
};
export type Batch = { entries: Entry[]; demo: boolean; partial: boolean; skipped: number };
export type Filters = { keywords: string; from: string; to: string; foreignOnly: boolean; publisher: string; lang: string };

function str(field: unknown) {
  return typeof field === 'string' ? field.trim() : '';
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
// Project only expected text fields. Never inherit an approval or a rights assertion from a file.
export function readEntry(value: unknown, restore = false): Entry | null {
  const data = record(value);
  const title = str(data.title);
  const rawUrl = str(data.url);
  if (!title || !/^https?:\/\//i.test(rawUrl)) return null;
  let url: URL;
  try { url = new URL(rawUrl); } catch { return null; }
  if (url.username || url.password) return null;
  const publication = str(data.publicationDatetime);
  const time = /(Z|[+-]\d\d:?\d\d)$/i.test(publication) ? Date.parse(publication) : NaN;
  const article: Article = {
    title, url: url.href, snippet: str(data.snippet), country: str(data.country),
    sourceCountry: str(data.sourceCountry) || str(data.atlasCountry),
    source: str(data.sourceDisplay) || str(data.source), language: str(data.language),
    publicationDatetime: Number.isFinite(time) && Math.abs(time) < 8.63e15 ? new Date(time).toISOString() : '',
  };
  const hint = inferArticleLanguage(article);
  const draft = restore ? record(data.review ?? data) : {};
  const lang = str(draft.lang) || hint.code;
  const review = {
    lang: /^[a-z]{2,3}$/.test(lang) ? lang : 'und',
    publisher: str(draft.publisher) || article.sourceCountry,
    urgent: draft.urgent === true, reviewer: str(draft.reviewer), basis: str(draft.basis),
    summary: str(draft.summary), rights: false, approvedAt: '',
  };
  return { article, hint, review };
}

export function readBatch(pages: unknown[]): Batch {
  const items = new Map<string, Entry>();
  let skipped = 0, partial = false, demo = false;
  for (const value of pages) {
    const page = record(value);
    const restore = page.format === 'wpm-desk-1' || page.format === 'wpm-review-1';
    if (restore && pages.length !== 1) throw new Error('작업 사본은 한 번에 하나만 열 수 있습니다.');
    if ((page.format && !restore) || !Array.isArray(page.items) || page.storage === 'disabled')
      throw new Error('뉴스 API 응답 또는 검수 사본 JSON인지 확인하세요.');
    demo ||= page.demo === true;
    partial ||= !!(page.partial || page.hasMore || Number(record(page.params).offset) > 0 || Number(page.total) > page.items.length);
    for (const raw of page.items) {
      const entry = readEntry(raw, restore);
      if (!entry) { skipped++; continue; }
      if (!items.has(entry.article.url)) items.set(entry.article.url, entry);
    }
  }
  if (!items.size && skipped) throw new Error('제목과 유효한 원문 주소를 가진 기사가 없습니다.');
  return { entries: [...items.values()], partial: partial || skipped > 0, skipped, demo };
}
export type DeskSettings = { title: string; alerts: string; keywords: string };
export function readSettings(input: unknown): DeskSettings | undefined {
  const page = record(input);
  if (page.format !== 'wpm-desk-1' || !page.settings) return;
  const settings = record(page.settings);
  return {title:str(settings.title), alerts:str(settings.alerts), keywords:str(settings.keywords)};
}
export function workCopy(batch: Batch, settings?: DeskSettings) {
  return JSON.stringify({
    format: 'wpm-desk-1', demo: batch.demo, partial: batch.partial, settings,
    items: batch.entries.map(({article, review}) => ({
      ...article, review: { ...review, rights: false, approvedAt: '' },
    })),
  });
}
export function missingFields({ article, review }: Entry) {
  const missing = [];
  if (!article.publicationDatetime) missing.push('발행 시각');
  if (!article.source) missing.push('출처');
  if (!knownCountry(review.publisher)) missing.push('매체 국가');
  if (review.lang === 'und') missing.push('언어');
  if (!/[가-힣]/.test(review.summary)) missing.push('한국어 요약');
  if (!review.reviewer.trim()) missing.push('검수자');
  if (!review.basis.trim() || !review.rights) missing.push('제공 근거 확인');
  return missing;
}
export function approved(entry: Entry) {
  return !!entry.review.approvedAt && !missingFields(entry).length;
}
export function revise(entry: Entry, patch: Partial<Omit<Review, 'approvedAt'>>): Entry {
  const review = { ...entry.review, ...patch, approvedAt: '' };
  if (patch.publisher !== undefined || patch.lang !== undefined || patch.basis !== undefined) review.rights = false;
  return { ...entry, review };
}
export function approve(entry: Entry): Entry {
  if (missingFields(entry).length) throw new Error('필수 검수 항목이 남았습니다.');
  return { ...entry, review: { ...entry.review, approvedAt: new Date().toISOString() } };
}

export function selectEntries(entries: Entry[], filters: Filters) {
  const keys = terms(filters.keywords).map(normalize);
  return entries.filter(({article: a, review: r}) => {
    if (filters.foreignOnly && isKorea(r.publisher)) return false;
    if (filters.publisher && filters.publisher !== (r.publisher.trim() || '미확인')) return false;
    if (filters.lang && filters.lang !== r.lang) return false;
    if (filters.from || filters.to) {
      if (!a.publicationDatetime) return false;
      const day = kst(Date.parse(a.publicationDatetime)).slice(0,10);
      if ((filters.from && day < filters.from) || (filters.to && day > filters.to)) return false;
    }
    const text = normalize(a.title + '\n' + a.snippet);
    return !keys.length || keys.some(k => text.includes(k));
  });
}
export function storyGroups(entries: Entry[]) {
  return groupForeignStories(entries.map(({article, review}) => ({
    ...article, language: review.lang,
  })));
}

// Build groups AFTER filtering out unapproved entries so no metadata leaks into exports.
export function reportRows(entries: Entry[], demo: boolean, partial: boolean) {
  const ready = entries.filter(approved);
  const byUrl = new Map(ready.map(e => [e.article.url, e]));
  return storyGroups(ready).flatMap(({members}, i) => members.map(member => {
    const { article, review } = byUrl.get(member.url)!;
    return {
      scope: (demo ? '가상 예시' : '내부 검토') + (partial ? ' · 일부 자료' : ''),
      group: i + 1, count: members.length,
      source: article.source, country: review.publisher.trim(), subject: article.country,
      published: kst(Date.parse(article.publicationDatetime)), url: article.url,
      language: languageNames[review.lang] || review.lang,
      summary: review.summary.trim(), urgent: review.urgent ? '긴급' : '일반',
      reviewer: review.reviewer.trim(), checked: kst(Date.parse(review.approvedAt)),
    };
  }));
}
function cell(value: string | number) {
  let text = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ');
  if (/^[\s\u200b-\u200f\u202a-\u202e]*[=+@-]/u.test(text.normalize('NFKC'))) text = "'" + text;
  return '"' + text.replaceAll('"','""') + '"';
}
export function csvReport(entries: Entry[], demo: boolean, partial: boolean) {
  const header = ['구분','기사군','관련 건수','매체','매체 소재국','기사 대상국','발행 KST','원문 주소','기사 언어','한국어 요약','우선순위','검수자','검수 KST'];
  const rows = reportRows(entries, demo, partial);
  if (!rows.length) throw new Error('검수 완료 기사가 없습니다.');
  return '\uFEFF' + [header,...rows.map(row => Object.values(row))].map(row => row.map(cell).join(',')).join('\r\n');
}
