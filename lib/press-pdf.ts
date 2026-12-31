import type { Browser, Page } from 'playwright';
import type { BookReport, ClipPage } from './press-ebook';
import { makeClipProject } from './press-clipping';

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function original(link: string) {
  if (!link) return '';
  try {
    const url = new URL(link);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return `<a href="${escape(url.href)}">원문 보기 · ${escape(url.host)}</a>`;
  } catch {
    return '';
  }
}

const styles = `
* { box-sizing:border-box }
body { margin:0; color:#142b41; font:11pt/1.65 "Apple SD Gothic Neo","Noto Sans CJK KR","Malgun Gothic",sans-serif;
  word-break:keep-all; overflow-wrap:anywhere; -webkit-print-color-adjust:exact }
header { border-top:1mm solid #142b41; padding-top:4mm; margin-bottom:5mm; break-inside:avoid }
h1,h2,p { margin:0 }
h1 { font:700 23pt/1.36 "AppleMyungjo","Noto Serif CJK KR","Malgun Gothic",serif; margin:2mm 0 }
h2 { font-size:12pt; line-height:1.45; break-after:avoid }
.tag,a { font-weight:700; color:#006e68; font-size:10pt }
.note,footer { color:#536779; font-size:9pt }
.totals { margin-top:4mm; border-block:1px solid #b3c0cb; padding:2.3mm 0; font-weight:700; white-space:pre-wrap }
aside { border-left:1mm solid #007b73; background:#f1f6f6; padding:4mm 5mm; margin-bottom:4mm }
aside h2 { color:#006e68 }
p { white-space:pre-wrap; margin:1.4mm 0; widows:3; orphans:3 }
article { padding:4mm 0; border-bottom:1px solid #ced8df; break-inside:avoid }
.urgent { color:#a62e26 }
.line,footer { display:flex; gap:4mm; align-items:baseline; justify-content:space-between; break-inside:avoid }
.line { break-after:avoid }
footer { break-before:avoid }
a { text-underline-offset:2px; font-size:9pt }
.plate { break-before:page; height:252mm; display:flex; flex-direction:column; gap:2mm }
.plate h2 { font-size:16pt }
.plate div,.plate h2,.plate p { flex:none }
.plate img { min-height:0; flex:1 1 0; width:100%; object-fit:contain; object-position:top center;
  padding-top:4mm; border-top:1px solid #b3c0cb }
`;

function markup(report: BookReport, clips: ClipPage[]) {
  const articles = report.items.map(item => `<article>
    <div class="line"><h2 class="${item.urgent ? 'urgent' : ''}">${escape(item.heading)}</h2>
    <span class="note">${escape(item.detail)}</span></div>
    <p>${escape(item.summary)}</p>
    <footer><span>${escape(item.signoff)}</span>${original(item.link)}</footer>
  </article>`).join('');
  const plates = (clips.length ? makeClipProject(clips).clips : []).map((clip, index) =>
    `<section class="plate">
      <div class="tag">신문 지면 ${index + 1} / ${clips.length}　·　${escape([clip.source, clip.date, clip.page].join(' · '))}</div>
      <h2>${escape(clip.title)}</h2>${clip.summary ? '<p>' + escape(clip.summary) + '</p>' : ''}
      <img alt="신문 지면" src="${clip.image}">
    </section>`).join('');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
    <title>${escape(report.title)}</title><style>${styles}</style></head><body>
    <header><div class="tag">${escape(report.scope)}</div>
    <h1>${escape(report.title)}</h1><div class="note">${escape(report.period)}</div>
    <div class="totals">${escape(report.totals)}</div></header>
    ${report.overview ? '<aside><h2>주요 동향</h2><p>' + escape(report.overview) + '</p></aside>' : ''}
    ${articles}${plates}</body></html>`;
}

// Two workers, each with a private browser. Only consecutive jobs share a
// process. Every report gets a fresh offline context with no prior page state.
type Worker = { browser?: Browser };
let active = 0;
const pending = new Set<(worker:Worker) => void>();
async function acquire():Promise<Worker> {
  if (active < 2) {
    active++;
    return {};
  }
  if (pending.size >= 18) throw Error('PDF 생성 대기 건수가 많습니다. 잠시 후 다시 시도하세요.');
  return new Promise<Worker>((resolve, reject) => {
    const next = (worker:Worker) => { clearTimeout(timer); resolve(worker); };
    const timer = setTimeout(() => {
      pending.delete(next);
      reject(Error('PDF 생성 대기 시간이 초과되었습니다.'));
    }, 40_000);
    pending.add(next);
  });
}

// A browser exit acknowledgement may be delayed even after the process exits.
// It must not hold a finished document or leave a worker permanently occupied.
async function closeWorker(worker:Worker){
  const browser=worker.browser;
  worker.browser=undefined;
  if(!browser)return;
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    await Promise.race([
      browser.close().catch(()=>{}),
      new Promise<void>(done=>{timer=setTimeout(done,4000);}),
    ]);
  }finally{clearTimeout(timer);}
}

async function render(worker:Worker,report: BookReport, html: string) {
  const { chromium } = await import('playwright');
  const launch = {headless:true, timeout:10_000};
  if (!worker.browser?.isConnected()) {
    worker.browser=await chromium.launch({...launch, channel:'chrome'}).catch(() => chromium.launch(launch));
  }
  const browser=worker.browser;
  let page:Page|undefined;
  const timer = setTimeout(() => {
    void browser.close({reason:'PDF 생성 시간 초과'}).catch(() => {});
  }, 25_000);
  try {
    page = await browser.newPage({
      javaScriptEnabled:false, offline:true, serviceWorkers:'block', locale:'ko-KR',
      viewport:{width:657, height:970},
    });
    await page.route('**/*', route => route.abort());
    await page.emulateMedia({media:'print'});
    await page.setContent(html, {timeout:10_000});
    const ready = await page.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.images).every(img => img.complete && img.naturalWidth && img.clientHeight > 160);
    });
    if (!ready) throw Error('신문 지면을 표시할 수 없습니다. 이미지와 요약 길이를 확인하세요.');
    const bar = 'width:100%;margin:0 18mm;display:flex;justify-content:space-between;' +
      'font:9pt Arial,sans-serif;color:#40596d';
    return await page.pdf({
      format:'A4', printBackground:true, displayHeaderFooter:true,
      margin:{top:'20mm', right:'18mm', bottom:'20mm', left:'18mm'},
      headerTemplate:`<div style="${bar};padding-top:5mm"><b style="letter-spacing:1.5px">WORLD PRESS MONITOR</b>
        <span>${escape(report.issue)}</span></div>`,
      footerTemplate:`<div style="${bar};padding-bottom:5mm;border-top:1px solid #b3c0cb;padding-top:2mm">
        <span>${escape(report.created)}</span><b><span class="pageNumber"></span> / <span class="totalPages"></span></b></div>`,
    });
  } finally {
    try {
      // newPage creates an isolated context. Wait for its disposal before handing off.
      await page?.context().close();
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function pressPdf(report: BookReport, clips: ClipPage[] = []): Promise<Uint8Array> {
  const worker=await acquire();
  try {
    return await render(worker,report,markup(report,clips));
  } catch(error) {
    await closeWorker(worker);
    throw error;
  } finally {
    const next = pending.values().next().value;
    if (next) {
      pending.delete(next);
      next(worker);
    } else {
      await closeWorker(worker);
      active--;
    }
  }
}
