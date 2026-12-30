import type { AnalysisHit, AnalysisReport } from './press-analysis';
import { brandKey } from './domestic-publishers';
import { kst } from './foreign-monitor';
import { groupForeignStories } from './foreign-stories';

const hour = 3_600_000;
export function elapsed(ms:number | null) {
  if (ms === null) return '미확인';
  if (ms < 60_000) return '1분 미만';
  const minutes = Math.floor(ms / 60_000);
  return [Math.floor(minutes/1440) && Math.floor(minutes/1440)+'일',
    Math.floor(minutes/60)%24 && Math.floor(minutes/60)%24+'시간',
    minutes%60 && minutes%60+'분'].filter(Boolean).join(' ');
}

export function pickupLag(report:AnalysisReport, hit:AnalysisHit) {
  const value = hit.row.article.publicationDatetime;
  const at = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? Date.parse(value) : NaN;
  return at >= report.start && at < report.end ? at - report.start : null;
}

export function pickupGroups(hits:AnalysisHit[]) {
  return groupForeignStories(hits.map(hit => ({...hit.row.article, hit})))
    .map(group => group.members.map(item => item.hit));
}

// A candidate in an outlet already confirmed for this scope stays in the review
// queue but cannot inflate the number of additional potential outlets.
function outlets(hits:AnalysisHit[]) {
  const confirmed = new Map<string,string>(), pending = new Map<string,string>();
  for (const hit of hits) {
    if (hit.relevant === 'rejected') continue;
    const source = hit.row.article.source.trim();
    const key = brandKey(source);
    if (!key || /^(매체미상|미상|미확인|unknown|n\/a|-)$/u.test(key)) continue;
    if (hit.relevant === 'confirmed') {
      confirmed.set(key,source);
      pending.delete(key);
    } else if (!confirmed.has(key)) pending.set(key,source);
  }
  const names = (values:Map<string,string>) => [...values.values()].sort((a,b) => a.localeCompare(b,'ko'));
  return {confirmed:names(confirmed),pending:names(pending)};
}

export function releaseImpact(report:AnalysisReport) {
  const verified = report.hits.filter(h => h.relevant === 'confirmed');
  const candidates = report.hits.filter(h => h.relevant === 'candidate');
  const rejected = report.hits.filter(h => h.relevant === 'rejected');
  const active = report.hits.filter(h => h.relevant !== 'rejected');
  const lags = verified.map(h => pickupLag(report,h)).filter((n):n is number => n !== null);
  const bands = [
    {label:'1시간 미만',count:0}, {label:'1시간 이상 6시간 미만',count:0},
    {label:'6시간 이상 24시간 미만',count:0}, {label:'24시간 이상',count:0},
  ];
  for (const lag of lags) bands[lag < hour ? 0 : lag < hour*6 ? 1 : lag < hour*24 ? 2 : 3].count++;
  return {
    report,verified,candidates,rejected,active, outlets:outlets(active),
    groups:pickupGroups(verified).length, bands, untimed:verified.length - lags.length,
    first:lags.length ? Math.min(...lags) : null,
  };
}

type Impact = ReturnType<typeof releaseImpact>;
export function agencyComparison(items:Impact[]) {
  const agencies = new Map<string,Impact[]>();
  for (const item of items) {
    const key = brandKey(item.report.agency);
    const records = agencies.get(key) ?? [];
    records.push(item);
    agencies.set(key,records);
  }
  return [...agencies.values()].map(records => {
    const first = records.map(r => r.first).filter((t):t is number => t !== null).sort((a,b) => a-b);
    const mid = Math.floor(first.length/2);
    return {
      name:records[0].report.agency || '기관 미입력', records,
      picked:records.filter(r => r.verified.length).length,
      outlets:outlets(records.flatMap(r => r.active)),
      median:first.length ? (first[mid] + first[Math.floor((first.length-1)/2)])/2 : null,
      timed:first.length,
    };
  });
}

function cell(text:string) {
  let cleaned = text.replace(/[\x00-\x1f\x7f]/g,' ');
  if (/^[\s\u200b-\u200f\u202a-\u202e]*[=+@-]/u.test(cleaned.normalize('NFKC'))) cleaned = "'" + cleaned;
  return '"' + cleaned.replaceAll('"','""') + '"';
}

// Aggregate export only. Evidence, private review fields and article text stay out.
export function releaseCsv(items:Impact[], demo:boolean) {
  const rows = [['구분','기관','보도자료','배포 KST','집계 종료 KST (미포함)','확인 매체','후보만 있는 매체',
    '확인 기사','확인 기사 묶음','검토 대기 기사','제외 기사','첫 확인 기사 게재까지 (초)','시간 미확인 기사']];
  for (const item of items) {
    const r = item.report;
    rows.push([demo ? '가상 예시' : '내부 검토용',r.agency,r.name,kst(r.start),kst(r.end),
      item.outlets.confirmed.length,item.outlets.pending.length,item.verified.length,item.groups,item.candidates.length,
      item.rejected.length,item.first === null ? '' : Math.floor(item.first / 1000),item.untimed].map(String));
  }
  return '\uFEFF'+rows.map(r => r.map(cell).join(',')).join('\r\n');
}
