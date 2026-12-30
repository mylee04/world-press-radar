export type Schedule = { morning: string; evening: string; lead: number; weekdays: boolean; enabled: boolean };
export const defaultSchedule: Schedule = {
  morning: '08:00', evening: '18:00', lead: 30, weekdays: true, enabled: false,
};

type Edition = '조간' | '석간';
export type Issue = {day: string; edition: Edition; start: number; end: number; due: number; prepare: number};

const minute = 60_000;
const dayMs = 1440 * minute;
const kstOffset = 9 * 60 * minute;

function minutes(clock: string) {
  return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
}

export function parseSchedule(value: unknown): Schedule {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('발행 일정을 확인하세요.');
  const {morning,evening,lead,weekdays,enabled} = value as Schedule;
  if (typeof morning !== 'string' || !/^(0\d|1[01]):[0-5]\d$/.test(morning))
    throw Error('조간 마감 시각은 00:00부터 11:59까지 입력하세요.');
  if (typeof evening !== 'string' || !/^(1[2-9]|2[0-3]):[0-5]\d$/.test(evening))
    throw Error('석간 마감 시각은 12:00부터 23:59까지 입력하세요.');
  if (!Number.isInteger(lead) || lead < 0 || lead > 180)
    throw Error('초안 준비 시간은 0분에서 180분 사이의 정수로 입력하세요.');
  const gap = minutes(evening) - minutes(morning);
  if (lead >= Math.min(gap,1440-gap)) throw Error('초안 준비 시간은 두 마감 시각 사이의 간격보다 짧아야 합니다.');
  if (typeof weekdays !== 'boolean' || typeof enabled !== 'boolean') throw Error('평일 발행과 자동 준비 설정을 확인하세요.');
  return {morning,evening,lead,weekdays,enabled};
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
  return !s.weekdays || (weekday >= 1 && weekday <= 5);
}

function issue(s: Schedule, calendar: number, edition: Edition): Issue {
  const day = dayLabel(calendar);
  const morning = calendar - kstOffset + minutes(s.morning) * minute;
  const evening = calendar - kstOffset + minutes(s.evening) * minute;
  const due = edition === '조간' ? morning : evening;
  const lead = s.lead * minute;
  const end = due - lead;
  // A Monday morning issue includes the weekend, starting at Friday evening's preparation cutoff.
  const previousDays = s.weekdays && new Date(calendar).getUTCDay() === 1 ? 3 : 1;
  const previousDue = edition === '조간' ? evening - previousDays * dayMs : morning;
  return {day,edition,start:previousDue - lead,end,due,prepare:end};
}

export function issueFor(s: Schedule, day: string, edition: Edition): Issue {
  const schedule = parseSchedule(s);
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('발행 기준일을 확인하세요.');
  const calendar = Date.parse(day + 'T00:00:00Z');
  if (dayLabel(calendar) !== day) throw Error('발행 기준일을 확인하세요.');
  if (edition !== '조간' && edition !== '석간') throw Error('조간 또는 석간을 선택하세요.');
  if (!active(schedule,calendar)) throw Error('평일 발행 설정에서는 주말을 선택할 수 없습니다.');
  return issue(schedule,calendar,edition);
}

// A fixed lead shifts both deadlines equally, so the last prepared issue is the last deadline at now + lead.
function nearby(s: Schedule, now: number, next: boolean): Issue {
  const schedule = parseSchedule(s);
  if (!Number.isFinite(now)) throw Error('조회 시각을 확인하세요.');
  const reference = next ? now : now + schedule.lead * minute;
  let calendar = Math.floor((reference + kstOffset) / dayMs) * dayMs;
  const editions: Edition[] = next ? ['조간','석간'] : ['석간','조간'];
  for (let i = 0; i <= 3; i++, calendar += next ? dayMs : -dayMs) {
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
