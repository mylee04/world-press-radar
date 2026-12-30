import { isKorea, knownCountry, kst, readBatch, selectEntries, today, type Entry, type Filters } from './foreign-monitor';

export const domesticKeywords = '군포시, 군포시청, 군포시장, 군포시의회, 산본, 금정역';
export const domesticAlerts = '논란, 반발, 민원, 비판, 감사 결과, 특혜, 지연, 대피, 사고, 화재, 침수, 유출, 중단, 긴급';
export const editions = ['전체', '조간', '석간'] as const;
export type Edition = typeof editions[number];

// Daily issue windows abut at 08:00 and 18:00 KST. An exact cutoff belongs to the next issue.
export function editionWindow(edition: Edition, day: string) {
  if (edition === '전체' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const midnight = Date.parse(day + 'T00:00:00+09:00');
  if (!Number.isFinite(midnight) || kst(midnight).slice(0, 10) !== day) return null;
  const hour = 3_600_000;
  const start = midnight + (edition === '조간' ? -6 : 8) * hour;
  const end = midnight + (edition === '조간' ? 8 : 18) * hour;
  return { start, end, from: kst(start).slice(0, 10), to: day };
}

export function latestIssue(entries: Entry[]) {
  let latest = -Infinity;
  for (const entry of entries) {
    const date = Date.parse(entry.article.publicationDatetime);
    if (date > latest && isKorea(entry.review.publisher)) latest = date;
  }
  // News after 18:00 belongs to the following morning.
  return Number.isFinite(latest) ? kst(latest + 6 * 3_600_000).slice(0, 10) : today();
}

export function selectDomestic(
  entries: Entry[], filters: Filters, edition: Edition, day: string, outlet = '', includeUnknown = false,
) {
  const window = editionWindow(edition, day);
  if (edition !== '전체' && !window) return [];
  const dateFilters = window ? { from: window.from, to: window.to } : {};
  return selectEntries(entries, { ...filters, ...dateFilters, foreignOnly: false, publisher: '' })
    .filter(({ article, review }) => {
      if (!isKorea(review.publisher) && !(includeUnknown && !knownCountry(review.publisher))) return false;
      if (outlet && article.source !== outlet) return false;
      if (!window) return true;
      const publication = Date.parse(article.publicationDatetime);
      return publication >= window.start && publication < window.end;
    });
}

// Fictional outlets and headlines for a single reporting day. No example comes pre-approved.
export function domesticSample() {
  const examples = [
    ['29T18:00', '예시 경기소식', '군포시, 금정역 환승 정류장 주변 보행로 정비', '군포시는 출퇴근 시간 보행 혼잡을 줄이기 위해 횡단보도 대기 공간을 넓힐 계획이다.'],
    ['29T18:25', '예시 수도권저널', '군포시, 금정역 환승 정류장 주변 보행로 정비', '금정역 일대 보행로 정비 공사가 다음 달 시작된다.'],
    ['29T22:15', '예시 시민방송', '산본역 막차 끊긴 뒤 귀갓길 불편 호소', '일부 주민들은 버스 배차 간격이 길어졌다며 군포시청에 민원을 냈다.'],
    ['30T05:40', '예시 경기소식', '군포시의회, 노후 공동주택 정비 예산 심의', '시의회가 공동주택 안전진단과 생활환경 개선 예산을 논의한다.'],
    ['30T07:55', '예시 생활경제', '군포시 전통시장 공동배송 참여 점포 늘어', '지역 배송비 지원 사업에 참여하는 소상공인이 늘었다.'],
    ['30T08:00', '예시 도시통신', '군포시, 어린이보호구역 안전 점검 나서', '학교 주변 시설물과 통학로를 살피는 합동 점검이 시작됐다.'],
    ['30T10:30', '예시 수도권저널', '산본 재건축 설명회에 주민 의견 잇따라', '군포시가 주거 환경 개선 계획과 공사 일정을 설명했다.'],
    ['30T14:10', '예시 시민방송', '금정역 인근 도로 공사 지연에 상인 반발', '상인들은 통행 제한이 길어지자 공사 일정과 우회로 안내를 요구했다.'],
    ['30T17:45', '예시 경기소식', '군포시청, 폭설 대비 버스 우회 노선 안내', '눈이 쌓이면 일부 경사 구간을 우회하도록 대중교통 운행 계획을 마련했다.'],
  ];
  return readBatch([{ demo: true, items: examples.map(([time, source, title, snippet], index) => ({
    source, title, snippet, sourceCountry: 'KR', country: 'KR', language: 'ko',
    publicationDatetime: '2026-12-' + time + ':00+09:00',
    url: 'https://example.org/domestic/' + index,
  })) }]);
}
