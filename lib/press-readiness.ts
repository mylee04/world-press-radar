import { kst } from './foreign-monitor';
import { issueKey, type Board, type Brief } from './press-briefing';
import { activeIssue, latestPrepared, nextIssue, type Issue } from './press-schedule';
import { groupAlerts } from './press-alerts';
import type { Scan, Watch } from './press-match';

export type ReadinessInput = {watch:Watch; board?:Board; local:boolean; demo:boolean};
type Feed = Scan['feeds'][number];
type Notice = {severity:'critical'|'review'|'note'; text:string};
export const statusLabels = {
  draft:'검수 대기', approved:'승인 · 미예약', queued:'전송 예약', sending:'전송 중', sent:'수신 서버 접수', failed:'접수 미확인',
};
const minute = 60_000;
const week = 7 * 86400_000;
const scanDelay = 30 * minute; // Two usual polling intervals, not an availability guarantee.
const grace = 2 * minute;

function feedException(feed:Feed, scanAt:number) {
  if (feed.overflow) return '수집 상한 초과 '+feed.overflow+'건 · 원문 목록 대조 필요';
  if (feed.gap) return '이전 수집 시각과 목록이 이어지지 않음 · 누락 가능';
  if (feed.status==='empty' || (feed.status==='ok' && !feed.count)) return '최근 제목 없음';
  if (feed.status==='disabled') return '수집 중지';
  if (feed.status==='timeout') return '시간 초과';
  if (feed.status!=='ok') return '조회 실패 ('+feed.status+')';
  const checked = Date.parse(feed.checkedAt||'');
  const published = Date.parse(feed.newestAt||'');
  if (!Number.isFinite(checked) || !Number.isFinite(published)) return '시각 미확인';
  if (scanAt-checked>scanDelay) return '이전 확인 기록';
  if (published>checked+minute) return '발행 시각 확인 필요';
  if (checked-published>=48*60*minute) return '최근 발행 48시간 이상 경과';
  return '';
}

function summaryCounts(b:Brief) {
  let total=0, written=0, title=0, text=0, unfilled=0;
  b.edits.forEach((entry,i)=>{
    if (!entry.include) return;
    total++;
    const done=/[가-힣]/.test(entry.summary);
    if (done) written++;
    const suggestion=b.suggestions?.[i];
    if (!suggestion?.summary.trim()) return;
    if (suggestion.source==='title') title++;
    else if (suggestion.source==='text') text++;
    if (!done) unfilled++;
  });
  return {total,written,title,text,unfilled};
}

// Look back only over the retention horizon and the active schedule. Existing reports can
// predate a settings change, so prefer the selected report's stored deadline for its status.
function scheduleReview(board:NonNullable<ReadinessInput['board']>, now:number) {
  const {schedule,since,cards,selected}=board;
  const missing:Issue[]=[];
  const lateDrafts:Issue[]=[];
  const next = nextIssue(schedule,now);
  const preview = next.prepare>now ? next : nextIssue(schedule,next.due);
  const latest = latestPrepared(schedule,now);
  const knownStart=typeof since==='number' && Number.isFinite(since) && since>0;
  if (schedule.enabled && knownStart) {
    let issue=latest;
    while (activeIssue(issue,since) && issue.prepare>now-week) {
      const key=issueKey(issue);
      const card=cards.find(c=>c.key===key);
      if (!card) missing.push(issue);
      else if (card.status==='draft' && !card.originalReceivedAt && (selected?.key===key ? selected.issue.due : issue.due)<=now)
        lateDrafts.push(issue);
      issue=latestPrepared(schedule,issue.prepare-1);
    }
  }
  return {missing,lateDrafts,latest,next,preview,knownStart};
}

export function pressReadiness({watch,board,local,demo}:ReadinessInput, currentTime:number) {
  const scan=watch.scan;
  const at=Date.parse(scan?.at||'');
  const now=demo && Number.isFinite(at) ? at : currentTime;
  const live=!demo&&!local;
  const age=Number.isFinite(at) ? Math.floor((now-at)/minute) : null;
  const notices:Notice[]=[];
  const add=(severity:Notice['severity'],text:string)=>notices.push({severity,text});
  const feeds=scan?.feeds||[];
  const checked=feeds.filter(f=>f.status==='ok'&&f.count>0).length;
  const exceptions=feeds.map(feed=>({feed,reason:feedException(feed,at)})).filter(f=>f.reason);
  const b=board?.selected;
  const summaries=b ? summaryCounts(b) : null;
  const alerts=groupAlerts(watch.rows.filter(r=>!watch.riskSummary?.dismissed.includes(r.article.url)));
  const schedule=board ? scheduleReview(board,now) : null;
  const scheduled=!!(live && board?.schedule.enabled && watch.auto);
  const failed=board?.cards.filter(c=>c.status==='failed')||[];
  const drafts=board?.cards.filter(c=>c.status==='draft')||[];

  if (!live) add('note',(demo?'가상 예시':'파일 분석')+'입니다. 자동 수집과 외부 전송은 실행하지 않습니다.');
  if (failed.length || b?.status==='failed')
    add('critical','전송 결과 미확인 '+(failed.length||1)+'건. 재전송 전에 수신처에서 접수 여부를 확인하세요.');
  if (watch.error) add('critical','최근 선별 실패. '+(scheduled&&board?.retryAt&&board.retryAt>now?
    kst(board.retryAt).slice(-5)+'에 자동으로 다시 시도합니다.':'마지막 성공 결과의 시각을 확인하고 다시 선별하세요.'));
  else if (!scan) add(watch.running?'note':'review',watch.running?'첫 선별 중입니다.':'조회 기록이 없습니다. 먼저 기사를 선별하세요.');
  else if (!scan.input) add('review','분석한 기사가 없습니다. 자료 범위와 수집 상태를 확인하세요.');
  if (live && scan) {
    if (age===null || age< -1) add('review','선별 시각이 불확실합니다. 기기 시계를 확인하세요.');
    else if (watch.auto && age>=scanDelay/minute)
      add('review','마지막 성공 조회가 '+age+'분 전입니다. 자동 선별과 서버 연결을 확인하세요.');
    const gaps=feeds.filter(f=>f.gap||f.overflow);
    if (gaps.length) add('review','매체 '+gaps.length+'곳의 수집 공백 가능성. 세부 점검에서 매체별 원문 목록을 대조하세요.');
    if (watch.input==='kr' && !checked)
      add('critical','제목을 수집한 국내 매체가 확인되지 않습니다. 매체별 상태를 점검하세요.');
    else if (exceptions.some(e=>e.feed.status!=='ok' || !e.feed.count))
      add('review','매체 '+exceptions.length+'곳의 수집 기록을 확인하세요. 필수 매체 누락 여부를 대조하세요.');
    else if (scan.partial) add('review','일부 기사만 분석했습니다. 조회 범위와 제외 내역을 확인하세요.');
    else if (exceptions.length) add('note','매체 '+exceptions.length+'곳의 확인 시각과 최근 발행일을 대조하세요.');
    if (watch.trimmed) add('review','보관 한도나 기한을 넘긴 기사가 있습니다. 보고 대상 기간을 대조하세요.');
  }
  if (board && schedule && live) {
    if (board.schedule.enabled && !watch.auto)
      add('review','자동 초안 준비가 중지됐습니다. 프로필 자동 선별을 켜세요.');
    if (scheduled) {
      const {next,latest}=schedule;
      const urgent=next.due-now<=10*minute;
      const card=board.cards.find(c=>c.key===issueKey(next));
      const lateStart=!!board.since && latest.prepare<board.since && latest.due>board.since;
      if (urgent && !card && schedule.knownStart)
        add('critical',issueKey(next)+' 마감까지 '+Math.ceil((next.due-now)/minute)+'분 · 초안이 없습니다. 수집 상태와 검수 시간을 확인하세요.');
      else if (urgent && card && !card.originalReceivedAt && ['draft','approved'].includes(card.status))
        add('critical',issueKey(next)+' 마감까지 '+Math.ceil((next.due-now)/minute)+'분 · '+statusLabels[card.status]+'. 검수와 납품 준비를 확인하세요.');
      if(lateStart && !card && latest.due>now)
        add('review','집계 이후 자동 준비가 켜졌습니다. 이번 회차의 수집 범위를 확인하세요.');
      const missing=schedule.missing.filter(i=>now-Math.max(i.prepare,board.since??0)>=grace || now>=i.due);
      if (missing.length) {
        const overdue=missing.filter(i=>i.due<=now);
        const issue=overdue[0] || missing[0];
        add(overdue.length?'critical':'review','초안 미생성 '+missing.length+'회 · '+issueKey(issue)+' '+kst(issue.due).slice(-5)+' '+(overdue.length?'마감 경과. ':'마감 예정. ')+'선별 후 회차를 확인하세요.');
      } else if (schedule.missing.length) add('note','집계 시각이 지났습니다. 초안 생성 여부를 새로고침해 확인하세요.');
      if (!schedule.knownStart) add('note','자동 준비를 시작한 시각이 없어 회차 누락 여부를 확인할 수 없습니다.');
      if (schedule.lateDrafts.length) add('critical','마감 후 미승인 '+schedule.lateDrafts.length+'회 · '+issueKey(schedule.lateDrafts[0])+' 검수 상태를 확인하세요.');
    }
  }
  if (!board) add('note','저장된 발행 일정과 보고서를 확인 중입니다.');
  if (b && summaries) {
    if (b.partial) add('review','선택한 회차에 일부 자료만 포함됐습니다. 원래 수집 범위를 확인하세요.');
    if (!summaries.total && !b.plates) add('review','보고서에 포함한 기사가 없습니다. 후보와 집계 시각을 확인하세요.');
    else if (summaries.written<summaries.total)
      add('review','한국어 요약 '+(summaries.total-summaries.written)+'건을 작성하거나 검수해 반영하세요.');
    if (b.status==='draft' || !b.approvedAt || !b.basis.trim() || !b.reviewer.trim())
      add('review','검수자와 제공 근거를 기록하고 원문·권한을 확인한 뒤 승인하세요.');
    const correction=b.corrections?.at(-1);
    if (correction && !correction.receivedAt && now-correction.requestedAt>10*minute)
      add('critical','수정 요청 후 10분이 지났습니다. 수정본의 재검수와 재접수 여부를 확인하세요.');
    if (b.status==='queued' && now-(b.dispatchAt??b.issue.due)>=grace)
      add('critical','예약 시각이 지났습니다. 새로고침 후 전송 이력을 확인하세요.');
    if (b.status==='sending' && now-(b.history.at(-1)?.at??b.issue.due)>=grace)
      add('critical','전송 처리 결과가 지연되고 있습니다. 접수 여부부터 확인하세요.');
    if (['queued','sending'].includes(b.status) && (!b.target || b.target.id!==board?.target?.id))
      add('critical','예약 수신처와 현재 수신처가 일치하지 않습니다. 전송 설정을 확인하세요.');
    if (b.status==='approved' && board?.target && live)
      add('note','승인만 완료됐습니다. 전송하려면 수신처를 확인하고 별도로 예약하세요.');
  }
  if (drafts.length && b?.status!=='draft') add('review','검수 대기 중인 다른 초안 '+drafts.length+'건을 확인하세요.');
  if (alerts.keyword.length) add('review','주의 표현이 있는 미검토 보도 '+alerts.keyword.length+'건을 대조하세요.');
  if (board && !b) add('note','선택한 보고서가 없습니다. 집계 후 회차를 열어 검수하세요.');
  if (live && board && !board.target)
    add('note','수신처 미등록으로 외부 전송이 꺼져 있습니다. 승인 후 파일로 저장할 수 있습니다.');

  const priority={critical:0,review:1,note:2};
  notices.sort((a,b)=>priority[a.severity]-priority[b.severity]);
  return {notices,age,checked,exceptions,summaries,alerts,schedule,scheduled,failed,drafts,live};
}
