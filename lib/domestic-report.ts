import type { ClipPage } from './press-ebook';
import { editionWindow } from './domestic-desk';
import type { Issue } from './press-schedule';
import { isKorea, kst, reportRows, type Entry } from './foreign-monitor';
import { writeHwpx, type Paragraph } from './domestic-report-hwpx';

export type ReportOptions = {
  entries: Entry[];
  clips?: ClipPage[];
  demo: boolean;
  partial: boolean;
  label: string;
  edition?: string;
  issueDate?: string;
  scheduled?: Issue;
  daily?:boolean;
  approvedTime?: number;
  // Only pass the editor-approved briefing. The report never derives a draft from article text.
  overview?: string;
};

// Use a single approved-row projection for print, HWPX and its text preview.
// Unapproved articles never influence the issue period, totals or group labels.
export function domesticReport(options: ReportOptions, now = Date.now()) {
  const { entries, label, demo, partial, scheduled, approvedTime } = options;
  const edition = scheduled && options.daily ? '일간' : scheduled?.edition ?? options.edition ?? '전체';
  const issueDate = scheduled?.day ?? options.issueDate ?? '';
  const stampedAt = approvedTime ?? now;
  if (edition !== '전체' && edition !== '조간' && edition !== '석간' && !(edition === '일간' && scheduled)) return null;
  const window = scheduled ?? (edition === '일간' ? null : editionWindow(edition, issueDate));
  if (edition !== '전체' && !window) return null;
  const domestic = entries.filter(({article, review}) => {
    if (!isKorea(review.publisher)) return false;
    const at = Date.parse(article.publicationDatetime);
    return Number.isFinite(at) && (!window || (at >= window.start && at < window.end));
  });
  const rows = reportRows(domestic, demo, partial);
  const plates=options.clips?.length??0;
  if (!rows.length && !(plates && scheduled && approvedTime)) return null;
  const groups = new Set(rows.map(row => row.group));
  const publishers = new Set(rows.map(row => row.source));
  const urgent = rows.filter(row => row.urgent === '긴급').length;
  const dates = rows.map(row => row.published).sort();
  const period = window
    ? '발행 범위 ' + kst(window.start) + ' 이상 ~ ' + kst(window.end) + ' 미만'
    : '선택 기사 발행 시각 ' + dates[0] + (dates[0] === dates.at(-1) ? '' : ' ~ ' + dates.at(-1));
  const issue = window ? issueDate + ' ' + edition : '전체 기간';
  const scope = [demo ? '가상 예시' : approvedTime !== undefined ? '내부 승인본' : '내부 검토본',
    partial ? '일부 자료' : '',
    scheduled ? '마감 ' + kst(scheduled.due) + ' KST' : window && now < window.end ? '마감 전' : '',
  ].filter(Boolean).join(' · ');
  const totals = '승인 ' + rows.length + '건   ·   기사군 ' + groups.size + '개   ·   출처 ' + publishers.size + '개   ·   긴급 ' + urgent + '건';
  rows.sort((a, b) =>
    Number(b.urgent === '긴급') - Number(a.urgent === '긴급') || b.published.localeCompare(a.published));
  return {
    title: label.trim() || '국내 언론 보도 동향',
    overview: options.overview?.trim().replace(/\r\n?/g, '\n') || '',
    issue, scope, period: period + ' KST', totals: (plates ? '웹 '+totals+'   ·   지면 '+plates+'건' : totals), created: (approvedTime !== undefined ? '승인 ' : '작성 ') + kst(stampedAt) + ' KST',
    filename: (demo ? '예시-' : '') + '국내-보도-' + (window ? issueDate + '-' + edition : '전체-' + kst(stampedAt).slice(0,10)) + '.hwpx',
    items: rows.map((row, index) => ({
      heading: String(index+1).padStart(2, '0') + '   ' + (row.urgent === '긴급' ? '[긴급] ' : '') + row.source,
      urgent: row.urgent === '긴급', summary: row.summary, link: demo ? '' : row.url,
      detail: row.published + ' KST · 기사군 ' + row.group + ' (' + row.count + '건)',
      signoff: '검수 ' + row.reviewer + ' · ' + row.checked + ' KST',
    })),
  };
}

export function domesticHwpx(report: NonNullable<ReturnType<typeof domesticReport>>, clips:ClipPage[]=[]) {
  const lines: Paragraph[] = [
    {style:'notice', text:report.issue + '    /    ' + report.scope},
    {style:'title', text:report.title},
    {style:'note', text:report.period},
    {style:'note', text:report.created},
    {style:'notice', text:report.totals},
  ];
  if (report.overview) {
    lines.push({style:'lead', text:'주요 동향'});
    for (const text of report.overview.split('\n')) lines.push({style:'body', text});
  }
  for (const item of report.items) {
    lines.push({style:item.urgent ? 'urgent' : 'lead', text:item.heading + '   ·   ' + item.detail});
    for (const text of item.summary.split(/\r?\n/)) lines.push({style:'body', text});
    if (item.link) lines.push({style:'note', text:'원문   ' + item.link});
    lines.push({style:'note', text:item.signoff});
  }
  return writeHwpx(report.title, lines, clips);
}
