import { isDomesticInput } from './domestic-profile';
import { lastChoice, selectedRow, type Screened, type Watch } from './press-match';

const dayMs = 86_400_000;
const dayOf = (at:number) => Math.floor((at + 9 * 3_600_000) / dayMs);
const date = (day:number) => new Date(day * dayMs).toISOString().slice(0,10);
function zero() {
  return { articles:0, mentions:0, selected:0, alerts:0, assessed:0, negative:0 };
}
type Counts = ReturnType<typeof zero>;
type Sample = { count:Counts; rows:number };
type Daily = {
  day:number; total:Counts; active?:Sample; partial:boolean; limited:boolean;
};
export type TrendWatch = Watch & { trend?:Daily[] };

export function pruneTrend(w:TrendWatch, now:number):boolean {
  if (!w.trend) return false;
  const today = dayOf(now);
  const retained = w.trend.filter(d => d.day > today-60 && d.day <= today);
  let changed = retained.length !== w.trend.length;
  for (const d of retained) {
    if (d.active && d.day < today-7) { delete d.active; changed = true; }
  }
  if (changed) w.trend = retained;
  return changed;
}

// URL identity is used in memory only. Review decisions change the original observation day.
function unique(rows:readonly Screened[], now:number) {
  const result = new Map<string,Screened>();
  for (const row of rows) {
    const at = Date.parse(row.at);
    if (!Number.isFinite(at) || at > now || dayOf(at) <= dayOf(now)-60 || !row.article.url) continue;
    const prior = result.get(row.article.url);
    if (!prior || Date.parse(prior.at) > at) result.set(row.article.url,row);
  }
  return result;
}
function samples(rows:Iterable<Screened>) {
  const days = new Map<number,Sample>();
  for (const row of rows) {
    const day = dayOf(Date.parse(row.at));
    const sample = days.get(day) ?? {rows:0,count:zero()};
    days.set(day,sample);
    sample.rows++;
    const choice = lastChoice(row);
    const selected = selectedRow(row);
    if (!selected && (choice !== 'reset' || row.match.kind === 'exclude')) continue;
    const counts = sample.count;
    counts.articles++;
    if (selected) counts.selected++;
    if (row.match.hit) counts.mentions++;
    if (choice === 'priority' || (choice === 'reset' && row.match.urgent)) counts.alerts++;
    if (row.model && row.model !== 'keyword-only' &&
        ['긍정 가능성','부정 가능성','판정 유보'].includes(row.match.tone)) {
      counts.assessed++;
      if (row.match.tone === '부정 가능성') counts.negative++;
    }
  }
  return days;
}

export function updateTrend(w:TrendWatch, now:number, previousRows?:readonly Screened[]):void {
  if (!isDomesticInput(w.input)) return;
  pruneTrend(w,now);
  const today = dayOf(now);
  const scanAt = Date.parse(w.scan?.at || '');
  const scanDay = dayOf(scanAt);
  const current = unique(w.rows,now);
  const active = samples(current.values());
  // A full queue can drop earlier articles even on the same day. Freeze their
  // last known counts once, without storing a URL, text, hash or reviewer.
  const dropped = samples([...unique(previousRows ?? [],now)].filter(([url]) => !current.has(url)).map(([,row]) => row));
  const history = new Map((w.trend ?? []).map(d => [d.day,d]));
  const days = new Set([...active.keys(), ...dropped.keys()]);
  if (scanAt <= now && scanDay > today-60) days.add(scanDay);
  for (const day of days) {
    const old = history.get(day);
    if (old && day < today-7) continue;
    const live = active.get(day) ?? {rows:0,count:zero()};
    const lost = dropped.get(day);
    const scan = day === scanDay ? w.scan : undefined;
    const limited = !!old?.limited || !!lost ||
      !!(scan && ((w.trimmed && w.rows.length >= 200) || scan.matched > w.rows.length));
    // A rolling seven-day expiry may remove just part of the oldest day
    // before the scan sees it. Never replace that day's total with a suffix.
    const incomplete = (old?.active?.rows ?? 0) > live.rows + (lost?.rows ?? 0);
    const total = zero();
    for (const key of Object.keys(total) as (keyof Counts)[]) {
      const archived = (old?.total[key] ?? 0) - (old?.active?.count[key] ?? 0);
      const observed = archived + live.count[key] + (lost?.count[key] ?? 0);
      total[key] = incomplete ? Math.max(old?.total[key] ?? 0, observed) : observed;
    }
    history.set(day, {
      day, total, limited, ...(day >= today-7 ? {active:live} : {}),
      partial: !!old?.partial || !!scan?.partial || (!old && !scan) || incomplete,
    });
  }
  w.trend = [...history.values()].sort((a,b) => a.day-b.day);
}

export function trendView(w:TrendWatch, now:number) {
  const today = dayOf(now);
  // Preview, uploaded files and pre-migration profiles may have no saved days.
  const snapshot = {...w, trend:w.trend?.map(d => ({...d}))};
  updateTrend(snapshot,now);
  const days = new Map(snapshot.trend?.map(d => [d.day,d]));
  function period(length:number, end:number) {
    const totals = zero();
    const start = end-length+1;
    let observed = 0, partial = 0, limited = 0;
    const daily = Array.from({length},(_,i) => {
      const item = days.get(start+i);
      if (!item) return null;
      observed++;
      if (item.partial || item.limited) partial++;
      if (item.limited) limited++;
      for (const key of Object.keys(totals) as (keyof Counts)[]) totals[key] += item.total[key];
      return { articles:item.total.articles, partial:item.partial || item.limited };
    });
    return {...totals, from:date(start), to:date(end), observed, missing:length-observed, partial, limited, daily};
  }
  const compare = (length:number) => ({current:period(length,today), previous:period(length,today-length)});
  return {
    id:w.id, name:w.criteria.name, scope:w.input, asOf:date(today),
    week:compare(7), month:compare(30),
  };
}
