export type Schedule = { morning: string; evening: string; lead: number; weekdays: boolean; enabled: boolean; daily?:boolean; holidays?:string[] };
export const defaultSchedule: Schedule = {
  morning: '08:00', evening: '18:00', lead: 30, weekdays: true, enabled: false,
};

type Edition = '조간' | '석간';
export type Issue = {day: string; edition: Edition; start: number; end: number; due: number; prepare: number; daily?:boolean};

const minute = 60_000;
const dayMs = 1440 * minute;
const kstOffset = 9 * 60 * minute;

function minutes(clock: string) {
  return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
}

export function parseSchedule(value: unknown): Schedule {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('발행 일정을 확인하세요.');
  const {morning,evening,lead,weekdays,enabled,daily,holidays} = value as Schedule;
  if (typeof morning !== 'string' || !/^(0\d|1[01]):[0-5]\d$/.test(morning))
    throw Error('조간 마감 시각은 00:00부터 11:59까지 입력하세요.');
  if (typeof evening !== 'string' || !/^(1[2-9]|2[0-3]):[0-5]\d$/.test(evening))
    throw Error('석간 마감 시각은 12:00부터 23:59까지 입력하세요.');
  if (!Number.isInteger(lead) || lead < 0 || lead > 180)
    throw Error('초안 준비 시간은 0분에서 180분 사이의 정수로 입력하세요.');
  if (daily!==undefined && typeof daily!=='boolean') throw Error('하루 발행 횟수를 확인하세요.');
  if (holidays!==undefined && (!Array.isArray(holidays) || holidays.length>366 ||
      holidays.some(day=>typeof day!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || dayLabel(Date.parse(day+'T00:00:00Z'))!==day)))
    throw Error('휴무일은 YYYY-MM-DD 형식으로 최대 366일까지 입력하세요.');
  const gap = minutes(evening) - minutes(morning);
  if (!daily && lead >= Math.min(gap,1440-gap)) throw Error('초안 준비 시간은 두 마감 시각 사이의 간격보다 짧아야 합니다.');
  if (typeof weekdays !== 'boolean' || typeof enabled !== 'boolean') throw Error('평일 발행과 자동 준비 설정을 확인하세요.');
  return {morning,evening,lead,weekdays,enabled,...(daily?{daily:true}:{}),
    ...(holidays?.length?{holidays:[...new Set(holidays)].sort()}:{})};
}

// Represent the KST calendar date as a UTC midnight so the host time zone never affects day arithmetic.
function dayLabel(calendar: number) {
  const date = new Date(calendar);
  if (!Number.isFinite(calendar) || !(date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999))
    throw Error('발행 기준일을 확인하세요.');
  return date.toISOString().slice(0,10);
}

function active(s: Schedule, calendar: number) {
  const weekday = new Date(calendar).getUTCDay();
  return (!s.weekdays || (weekday >= 1 && weekday <= 5)) && !s.holidays?.includes(dayLabel(calendar));
}

function issue(s: Schedule, calendar: number, edition: Edition): Issue {
  const day = dayLabel(calendar);
  const morning = calendar - kstOffset + minutes(s.morning) * minute;
  const evening = calendar - kstOffset + minutes(s.evening) * minute;
  const due = edition === '조간' ? morning : evening;
  const lead = s.lead * minute;
  const end = due - lead;
  // Start at the prior active edition's cutoff, so a break never loses articles.
  let previousDue=morning;
  if(edition==='조간'){
    let previous=calendar-dayMs;
    while(!active(s,previous))previous-=dayMs;
    previousDue=previous-kstOffset+minutes(s.daily?s.morning:s.evening)*minute;
  }
  return {day,edition,start:previousDue-lead,end,due,prepare:end,...(s.daily?{daily:true}:{})};
}

export function issueFor(s: Schedule, day: string, edition: Edition): Issue {
  const schedule = parseSchedule(s);
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('발행 기준일을 확인하세요.');
  const calendar = Date.parse(day + 'T00:00:00Z');
  if (dayLabel(calendar) !== day) throw Error('발행 기준일을 확인하세요.');
  if (edition !== '조간' && edition !== '석간') throw Error('조간 또는 석간을 선택하세요.');
  if (schedule.daily && edition==='석간') throw Error('하루 한 번 발행하는 일정은 조간 합본만 선택할 수 있습니다.');
  if (!active(schedule,calendar)) throw Error('이 날짜는 발행하지 않습니다. 다음 발행일에 기사를 합산합니다.');
  return issue(schedule,calendar,edition);
}

// A fixed lead shifts both deadlines equally, so the last prepared issue is the last deadline at now + lead.
function nearby(s: Schedule, now: number, next: boolean): Issue {
  const schedule = parseSchedule(s);
  if (!Number.isFinite(now)) throw Error('조회 시각을 확인하세요.');
  const reference = next ? now : now + schedule.lead * minute;
  let calendar = Math.floor((reference + kstOffset) / dayMs) * dayMs;
  const editions: Edition[] = schedule.daily ? ['조간'] : next ? ['조간','석간'] : ['석간','조간'];
  // Even when only weekdays are active, each three-day span has a weekday.
  const bound=3*((schedule.holidays?.length??0)+1);
  for (let i = 0; i <= bound; i++, calendar += next ? dayMs : -dayMs) {
    if (!active(schedule,calendar)) continue;
    for (const edition of editions) {
      const candidate = issue(schedule,calendar,edition);
      if (next ? candidate.due > now : candidate.prepare <= now) return candidate;
    }
  }
  throw Error('발행 일정을 계산할 수 없습니다.');
}

export const nextIssue = (s: Schedule, now: number) => nearby(s,now,true);
export const latestPrepared = (s: Schedule, now: number) => nearby(s,now,false);

// A schedule activated during the review window still owes this edition.
// Activating it after the deadline must not create a retroactive obligation.
export function activeIssue(i:Issue,since:number){
  return i.prepare>=since || i.due>since;
}

export function activationNotice(s:Schedule,now:number){
  if(!s.enabled)return '';
  const latest=latestPrepared(s,now);
  const sameDay=latest.day===dayLabel(now+kstOffset);
  if(latest.due>now){
    const left=Math.ceil((latest.due-now)/minute);
    return '이미 집계 시각이 지났습니다. 저장하면 이번 '+latest.edition+' 초안을 바로 준비합니다. 마감까지 '+left+'분 남아 수집 범위와 검수 시간을 확인해야 합니다.';
  }
  if(sameDay && now-latest.due<60*minute)
    return '이번 '+latest.edition+' 마감이 지났습니다. 지난 회차는 자동으로 생성되지 않습니다. 필요하면 회차를 직접 선택해 초안을 만드세요.';
  if(s.lead<10)return '검수 시간이 10분 미만입니다. 수집과 검수를 마치기 전에 마감이 지날 수 있습니다.';
  return '';
}
