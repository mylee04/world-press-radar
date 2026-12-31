import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PressReadiness } from '../components/press-readiness';
import { issueKey, type Brief } from './press-briefing';
import { pressReadiness, type ReadinessInput } from './press-readiness';
import { defaultSchedule, issueFor } from './press-schedule';
import { scoreRows, type Watch } from './press-match';

const kst=(time:string)=>Date.parse('2026-12-30T'+time+':00+09:00');
const now=kst('07:50');
const at=new Date(now).toISOString();
const issue=issueFor(defaultSchedule,'2026-12-30','조간');
const target={id:'id', label:'수신 서버'};
const criteria={name:'테스트',keywords:['시청'],topics:[],alerts:[],exclusions:[]};
const articles=[1,2].map(i=>({
  title:'시청 보도',source:'신문',language:'ko',sourceCountry:'KR',country:'KR',
  url:'https://example.org/'+i,publicationDatetime:new Date(kst('06:10')).toISOString(),snippet:'',
}));
const rows=scoreRows(criteria,articles,new Map(),'local',[],at);
function input():ReadinessInput {
  const watch:Watch={id:'x',auto:true,input:'kr',revision:1,criteria,rows,scan:{
    model:'local',input:2,matched:2,excluded:0,partial:false,at,
    feeds:[{source:'신문',country:'KR',count:2,status:'ok',checkedAt:at,newestAt:articles[0].publicationDatetime}],
  }};
  const b:Brief={issue,key:issueKey(issue),created:issue.prepare,version:1,partial:false,status:'draft',reviewer:'',basis:'',
    rows,edits:rows.map(()=>({summary:'',include:true,urgent:false})),history:[]};
  return {watch,demo:false,local:false,board:{selected:b,target,revision:1,schedule:{...defaultSchedule,enabled:true},since:kst('06:30'),
    cards:[{key:b.key,status:b.status}]}};
}
const messages=(i:ReadinessInput,time=now)=>pressReadiness(i,time).notices.map(n=>n.text).join('\n');

test('stale, empty, missing and partial input retain visible cautions',()=>{
  const i=input();
  const scan=i.watch.scan!;
  scan.at=new Date(kst('07:20')).toISOString();
  scan.partial=true;
  scan.feeds.push({source:'기타신문',country:'KR',count:0,status:'timeout',checkedAt:at});
  const result=pressReadiness(i,now);
  assert.equal(result.checked,1);
  assert.equal(result.exceptions[0].reason,'시간 초과');
  assert.match(messages(i),/30분 전/);
  const html=renderToStaticMarkup(createElement(PressReadiness,i));
  assert.match(html,/기타신문 · 시간 초과/);
  scan.feeds[0].newestAt='2026-12-27T01:00:00Z';
  assert.equal(pressReadiness(i,now).exceptions[0].reason,'최근 발행 48시간 이상 경과');
  scan.feeds=[]; scan.input=0;
  assert.match(messages(i),/분석한 기사가 없습니다/);
  assert.equal(pressReadiness(i,now).notices[0].severity,'critical');
  i.watch.scan=undefined;
  assert.match(messages(i),/조회 기록이 없습니다/);
  i.watch.error='failure';
  assert.match(messages(i),/최근 선별 실패/);
});

test('scheduled alerts respect activation, grace time, elapsed deadlines and next issue preview',()=>{
  const i=input();
  const board=i.board!;
  assert.equal(pressReadiness(i,now).schedule?.preview.edition,'석간');
  assert.equal(pressReadiness(i,now).schedule?.next.edition,'조간');
  assert.match(messages(i,kst('08:00')),/마감 후 미승인/);
  board.selected=undefined;
  board.cards=[];
  assert.doesNotMatch(messages(i,kst('07:31')),/미생성/);
  assert.match(messages(i),/미생성/);
  assert.match(messages(i,kst('08:00')),/마감 경과/);
  board.since=kst('07:45');
  assert.match(messages(i),/집계 이후 자동 준비/);
  assert.match(messages(i),/초안이 없습니다/);
  board.since=undefined;
  assert.match(messages(i),/누락 여부를 확인할 수 없습니다/);
  board.schedule.enabled=false;
  assert.doesNotMatch(messages(i,kst('20:00')),/미생성|미승인/);
});

test('title and supplied-text suggestions are separate from filled and approved summaries',()=>{
  const i=input();
  const b=i.board!.selected!;
  b.suggestions={0:{model:'test',source:'title',summary:'첫 초안'},1:{model:'test',source:'text',summary:'두 번째 초안'}};
  b.edits[1].summary='작성한 문안';
  assert.deepEqual(pressReadiness(i,now).summaries,{total:2,written:1,title:1,text:1,unfilled:1});
  assert.match(messages(i),/제공 근거/);
  const html=renderToStaticMarkup(createElement(PressReadiness,i));
  assert.match(html,/제목 기반 초안은 본문을 반영하지 않습니다/);
  assert.doesNotMatch(html,/첫 초안|작성한 문안/);
  b.edits[0].include=false;
  assert.deepEqual(pressReadiness(i,now).summaries,{total:1,written:1,title:0,text:1,unfilled:0});
});

test('failed and delayed jobs warn about acknowledgment, without treating approval as proof of transmission',()=>{
  const i=input();
  const board=i.board!;
  const b=board.selected!;
  const setStatus=(status:Brief['status'])=>{b.status=status;board.cards[0].status=status;};
  setStatus('approved');
  assert.match(messages(i),/제공 근거/);
  b.basis='이용 범위'; b.reviewer='검수자'; b.approvedAt=now;
  b.edits.forEach(edit=>{edit.summary='완료';});
  assert.match(messages(i),/별도로 예약/);
  board.target=undefined;
  assert.match(messages(i),/수신처 미등록/);
  setStatus('queued');
  assert.match(messages(i),/예약 수신처/);
  b.target=target; board.target=target;
  assert.doesNotMatch(messages(i),/예약 시각이 지났습니다/);
  assert.match(messages(i,kst('08:03')),/예약 시각이 지났습니다/);
  setStatus('sending');
  assert.match(messages(i,kst('08:03')),/처리 결과가 지연/);
  setStatus('failed');
  assert.match(messages(i),/재전송 전에/);
  setStatus('sent');
  const html=renderToStaticMarkup(createElement(PressReadiness,i));
  assert.match(html,/담당자 열람 여부는 알 수 없습니다/);
});

test('demo and file mode cannot imply active scheduling, delivery or current source status',()=>{
  for (const demo of [true,false]){
    const i={...input(),demo,local:true};
    const result=pressReadiness(i,now+2*86400_000);
    assert.equal(result.live,false);
    assert.equal(result.scheduled,false);
    assert.match(messages(i),/외부 전송은 실행하지 않습니다/);
    assert.doesNotMatch(messages(i),/마감 경과|수신처 미등록|자동 선별과 서버/);
  }
});

test('the ten-minute correction target does not move the original delivery deadline',()=>{
  const i=input();
  const brief=i.board!.selected!;
  i.board!.cards[0].originalReceivedAt=now;
  brief.original={receivedAt:now,approvedAt:now-1000,reviewer:'검수',target};
  brief.corrections=[{requestedAt:issue.due,reason:'정정',by:'담당자'}];
  assert.doesNotMatch(messages(i,issue.due+600000),/마감 후 미승인|수정 요청 후/);
  assert.match(messages(i,issue.due+600001),/수정 요청 후 10분/);
  brief.status='queued';
  brief.dispatchAt=issue.due+600001;
  assert.doesNotMatch(messages(i,issue.due+600002),/예약 시각이 지났습니다/);
});
