import { lastChoice, type Screened, type Watch } from './press-match';

export const alertLabels = {
  urgent: '긴급 지정',
  keyword: '주의 표현',
  negative: '부정 가능성',
} as const;
export type AlertLevel = keyof typeof alertLabels;
export const alertLevels = Object.keys(alertLabels) as AlertLevel[];
export type AlertGroups = Record<AlertLevel, Screened[]>;

export function groupAlerts(rows: Screened[]): AlertGroups {
  const groups: AlertGroups = { urgent:[], keyword:[], negative:[] };
  for (const row of rows) {
    const decision = lastChoice(row);
    const match = row.match;
    if (decision === 'priority') groups.urgent.push(row);
    else if (decision === 'reset' && match.kind !== 'exclude' && match.learned !== 'mute') {
      if (match.urgent) groups.keyword.push(row);
      else if (match.tone === '부정 가능성') groups.negative.push(row);
    }
  }
  for (const level of alertLevels) {
    groups[level].sort((a,b) => b.article.publicationDatetime.localeCompare(a.article.publicationDatetime));
  }
  return groups;
}

export type AlertState = {
  id: string;
  at: number;
  known: Set<string>;
  fresh: Set<string>;
};

// The first successful snapshot is a baseline. Decisions can change the panel immediately
// but only a later completed scan can produce an operating-system notification.
export function refreshAlerts(
  previous: AlertState | null,
  watch: Pick<Watch,'id'|'scan'|'running'|'error'>,
  groups: AlertGroups,
): { state: AlertState | null; added: number } {
  const prior = previous?.id === watch.id ? previous : null;
  const at = Date.parse(watch.scan?.at || '');
  if (!Number.isFinite(at) || watch.running || watch.error || (prior && at < prior.at)) {
    return {state:prior, added:0};
  }
  const current = new Set(alertLevels.flatMap(level=>groups[level].map(row=>row.article.url)));
  const known = new Set(prior?.known);
  const fresh = new Set<string>();
  const advanced = prior && at > prior.at;
  for (const url of current) {
    if (advanced ? !known.has(url) : prior?.fresh.has(url)) fresh.add(url);
    known.add(url);
  }
  return {state:{id:watch.id,at,known,fresh}, added:advanced ? fresh.size : 0};
}

// Only this aggregate is shown outside the signed-in page.
export function notificationText(count: number) {
  return {title:'World Press Radar', body:'새로 검토할 보도 ' + count + '건이 있습니다. 열린 탭에서 확인하세요.'};
}
