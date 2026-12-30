import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ForeignReport } from '../components/foreign-report';
import { readEntry, type Entry } from './foreign-monitor';
import { defaultSchedule, issueFor } from './press-schedule';
import { domesticHwpx, domesticReport, type ReportOptions } from './domestic-report';

function fixture(id:string, time:string, urgent=false): Entry {
  const entry = readEntry({
    title: 'omitted-title-' + id, snippet: 'omitted-body', source:'예시신문 ' + id,
    sourceCountry:'KR', language:'ko', url:'https://example.org/' + id + '?a=1&b=2',
    publicationDatetime:'2026-12-' + time + ':00+09:00',
  })!;
  return {...entry, review:{
    ...entry.review, urgent, reviewer:'홍길동', rights:true, basis:'internal-only',
    summary:'검수한 요약 <' + id + '> & 현황', approvedAt:'2026-12-30T07:00:00+09:00',
  }};
}
const options: ReportOptions = {
  label:'시청 보도 동향', issueDate:'2026-12-30', edition:'조간', demo:false, partial:true,
  entries:[fixture('A','29T18:00',true),fixture('B','30T07:59'),fixture('C','30T08:00'),fixture('D','30T18:00')],
};

test('KST morning and evening editions honor cutoff times, count approved stories and surface urgent summaries first', () => {
  const am = domesticReport(options, Date.parse('2026-12-30T07:10:00+09:00'))!;
  assert.equal(am.items.length,2);
  assert.ok(am.items[0].urgent);
  assert.match(am.scope,/일부 자료 · 마감 전/);
  assert.match(am.filename,/2026-12-30-조간\.hwpx$/);
  const pm = domesticReport({...options, edition:'석간'})!;
  assert.equal(pm.items.length,1);
  assert.match(pm.items[0].heading,/예시신문 C/);
  assert.equal(domesticReport({...options, edition:'전체'})!.items.length,4);
  assert.equal(domesticReport({...options, issueDate:'2026-02-31'}),null);
});

test('Report and HWPX omit unapproved, foreign, revoked and out-of-window stories, raw article text and private rights notes', () => {
  const hidden = [fixture('unapproved','30T06:00'),fixture('revoked','30T06:10'),fixture('overseas','30T06:20')];
  hidden[0].review.approvedAt = '';
  hidden[1].review.rights = false;
  hidden[2].review.publisher = 'US';
  assert.equal(domesticReport({...options,entries:hidden}),null);
  const report = domesticReport({...options, entries:[...hidden,...options.entries]})!;
  assert.equal(report.items.length,2);
  const bytes = domesticHwpx(report);
  const archive = new TextDecoder().decode(bytes);
  assert.equal(new DataView(bytes.buffer).getUint32(0,true),0x04034b50);
  assert.equal(new DataView(bytes.buffer).getUint32(bytes.length-22,true),0x06054b50);
  assert.match(archive,/mimetypeapplication\/hwp\+zip/);
  assert.match(archive,/Contents\/section0.xml/);
  assert.match(archive,/검수한 요약 &lt;A&gt; &amp; 현황/);
  assert.match(archive,/example.org\/A\?a=1&amp;b=2/);
  assert.doesNotMatch(archive,/omitted-|internal-only|unapproved|revoked|overseas|예시신문 C|예시신문 D/);
});

test('Example documents are labeled and do not export example article links', () => {
  const demo = domesticReport({...options, demo:true})!;
  const archive = new TextDecoder().decode(domesticHwpx(demo));
  assert.match(archive,/가상 예시/);
  assert.doesNotMatch(archive,/example.org/);
});

test('approved scheduled issue exports the actual weekend interval, deadline and approval timestamp', () => {
  const scheduled = issueFor({...defaultSchedule, morning:'07:30', evening:'17:15', lead:45}, '2026-12-28', '조간');
  const approvedTime = Date.parse('2026-12-28T07:05:00+09:00');
  const entries = [
    fixture('prior','25T16:29'), fixture('first','25T16:30'), fixture('weekend','26T11:30'),
    fixture('last','28T06:44'), fixture('next','28T06:45'), fixture('revoked','28T06:30'),
  ];
  entries[5].review.rights = false;
  const report = domesticReport({...options, edition:'석간', entries, scheduled, approvedTime},
    Date.parse('2026-12-31T12:00:00+09:00'))!;
  assert.equal(report.issue,'2026-12-28 조간');
  assert.equal(report.filename,'국내-보도-2026-12-28-조간.hwpx');
  assert.equal(report.created,'승인 2026-12-28 07:05 KST');
  assert.match(report.scope,/마감 2026-12-28 07:30 KST/);
  assert.match(report.period,/2026-12-25 16:30 이상 ~ 2026-12-28 06:45 미만/);
  assert.deepEqual(report.items.map(row=>row.summary), ['last','weekend','first'].map(id=>'검수한 요약 <'+id+'> & 현황'));
  const archive = new TextDecoder().decode(domesticHwpx(report));
  assert.match(archive,/마감 2026-12-28 07:30 KST/);
  assert.match(archive,/승인 2026-12-28 07:05 KST/);
  assert.doesNotMatch(archive,/예시신문 (?:prior|next|revoked)/);
});

test('approved Korean overview is optional, escaped and printed above individual summaries', () => {
  const briefing = {...options, overview:'  교통 <대책> & 안전\r\n주민 의견을 확인했다.  '};
  const report = domesticReport(briefing)!;
  assert.equal(report.overview, '교통 <대책> & 안전\n주민 의견을 확인했다.');
  const html = renderToStaticMarkup(createElement(ForeignReport,{...briefing,domestic:true}));
  for (const output of [html, new TextDecoder().decode(domesticHwpx(report))]) {
    assert.match(output,/주요 동향/);
    assert.match(output,/교통 &lt;대책&gt; &amp; 안전/);
    assert.ok(output.indexOf('주민 의견을 확인했다.') > output.indexOf('주요 동향'));
    assert.ok(output.indexOf('예시신문 A') > output.indexOf('주민 의견을 확인했다.'));
  }
  const blank = domesticReport({...options,overview:'  \n '})!;
  assert.doesNotMatch(new TextDecoder().decode(domesticHwpx(blank)),/주요 동향/);
  const without = renderToStaticMarkup(createElement(ForeignReport,{...options,domestic:true}));
  assert.doesNotMatch(without,/주요 동향/);
  const unapproved = fixture('draft','30T02:00');
  unapproved.review.approvedAt = '';
  const noRows = {...briefing,entries:[unapproved]};
  assert.equal(domesticReport(noRows),null);
  const blocked = renderToStaticMarkup(createElement(ForeignReport,{...noRows,domestic:true}));
  assert.doesNotMatch(blocked,/주민 의견|주요 동향|한글 문서 저장/);
});
