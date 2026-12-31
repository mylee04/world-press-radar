import { buildNewsApiUrl, type NewsApiResponse } from './news-api';
import { parseNewsKeywords } from './news-keywords';
import { readBatch, terms } from './foreign-monitor';

export type Query = { keywords: string; from: string; to: string; cutoff?: string };
export function apiSearch(query: Query, offset: number) {
  const p = new URLSearchParams({ limit: '100', offset: String(offset), view: 'monitor' });
  const keys = terms(query.keywords);
  for (const key of keys) p.append('keyword', key);
  if (!keys.length || !parseNewsKeywords(p)) throw new Error('검색어를 1~30개, 각 80자 이내로 입력하세요.');
  if (!query.from || !query.to || query.from > query.to) throw new Error('조회할 시작일과 종료일을 확인하세요.');
  // Keep arrivals after the initial request out of later offset pages.
  if (query.cutoff) p.set('created_to', query.cutoff);
  p.set('publication_from', new Date(query.from + 'T00:00:00+09:00').toISOString());
  p.set('publication_to', new Date(query.to + 'T23:59:59.999+09:00').toISOString());
  return buildNewsApiUrl('/api/news') + '/?' + p.toString();
}

export async function queryArticles(query: Query, offset: number, signal: AbortSignal) {
  const response = await fetch(apiSearch(query, offset), { cache: 'no-store', credentials: 'same-origin', signal });
  if ([401, 403].includes(response.status)) throw new Error('고객 토큰과 검색 권한을 확인하세요.');
  if (response.status === 503) throw new Error('기사 DB 장애로 조회하지 못했습니다. 검색 결과가 없는 것이 아닙니다. 기존 화면은 유지됩니다.');
  if (response.status === 429) throw new Error('조회 한도를 초과했습니다. 잠시 후 다시 시도하세요.');
  if (!response.ok) throw new Error('뉴스 조회 실패 (' + response.status + '). 날짜 범위와 연결 상태를 확인하세요.');
  const json = await response.json() as NewsApiResponse;
  if (json.storage !== 'postgres' || !Array.isArray(json.items)) throw new Error('현재 기사 저장소를 조회할 수 없습니다.');
  if (JSON.stringify(json.params?.keywords) !== JSON.stringify(terms(query.keywords)))
    throw new Error('연결된 뉴스 서버가 다국어 검색을 지원하지 않습니다. API 업데이트가 필요합니다.');
  if (json.params.offset !== offset) throw new Error('조회 가능한 페이지 범위가 끝났습니다. 검색 기간을 줄여 주세요.');
  const next = offset + json.items.length;
  const more = json.hasMore ?? next < json.total;
  if (!json.items.length && more) throw new Error('다음 페이지를 가져올 수 없습니다. 기간을 줄여 주세요.');
  const batch = readBatch([{ items: json.items, hasMore: more }]);
  return { batch, next: more ? next : null };
}
