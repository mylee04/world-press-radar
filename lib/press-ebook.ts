import type { domesticReport } from './domestic-report';
import { makeClipProject } from './press-clipping';

export type BookReport = NonNullable<ReturnType<typeof domesticReport>>;
export type ClipPage = {
  title: string;
  source: string;
  date: string;
  page: string;
  summary: string;
  image: string;
};

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// Keep article URLs copyable, without any external navigation or automatic previews.
function address(value: string) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
    return '<p class="address">원문 주소 <bdi>' + escape(url.href) + '</bdi></p>';
  } catch {
    return '';
  }
}

function imageTag(clip: ClipPage) {
  return '<img src="' + clip.image + '" alt="' + escape(clip.source + ' ' + clip.page + ' ' + clip.title) + '">';
}

type Page = { label: string; title: string; body: string; detail?: string; urgent?: boolean; extra?: string };

function pagesFor(report: BookReport | null, clips: ClipPage[]) {
  const pages: Page[] = [];
  if (report?.overview) pages.push({ label: '브리핑', title: '주요 동향', body: report.overview });
  for (const item of report?.items ?? []) {
    pages.push({
      label: '보도 요약', title: item.heading.replace(/^\d+\s+(?:\[긴급\] )?/, ''),
      detail: item.detail, urgent: item.urgent, body: item.summary,
      extra: '<footer>' + escape(item.signoff) + address(item.link) + '</footer>',
    });
  }
  for (const clip of clips) {
    pages.push({
      label: '신문 지면', title: clip.title, detail: [clip.source, clip.date, clip.page].join(' · '),
      body: clip.summary, extra: imageTag(clip),
    });
  }
  return pages;
}

function pageMarkup(page: Page, index: number) {
  return `<article aria-labelledby="title-${index}">
    <div class="rubric">${page.label}${page.urgent ? '<strong>긴급</strong>' : ''}<span>${String(index + 1).padStart(2, '0')}</span></div>
    <h2 id="title-${index}">${escape(page.title)}</h2>
    ${page.detail ? '<div class="detail">' + escape(page.detail) + '</div>' : ''}
    ${page.body ? '<p class="summary">' + escape(page.body) + '</p>' : ''}
    ${page.extra ?? ''}
  </article>`;
}

function entryMarkup(page: Page, index: number) {
  return `<button class="entry"><span>${String(index + 1).padStart(2, '0')}</span>
    <span>${page.urgent ? '<strong>긴급</strong> ' : ''}${escape(page.title)}
      <small>${escape(page.label === '보도 요약' ? page.body : page.detail || page.label)}</small>
    </span></button>`;
}

export async function ebookHtml(report: BookReport | null, clips: ClipPage[] = [], embedded=false) {
  const reader=embedded?'':'('+installReader.toString()+')(window);';
  const hash=async (text:string)=>btoa(String.fromCharCode(...new Uint8Array(
    await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))));
  const scripts=embedded?"'none'":"'sha256-"+await hash(reader)+"'";
  const title = escape(report?.title || '신문 지면 스크랩');
  const pages = pagesFor(report, clips.length ? makeClipProject(clips).clips : []);
  if (!pages.length) throw new Error('전자책에 담을 기사를 선택해 주세요.');
  // Hash the fixed reader resources so repeated exports have identical attachment bytes.
  return `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'sha256-${await hash(styles)}'; script-src ${scripts}; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="format-detection" content="telephone=no,email=no,address=no">
<title>${title}</title>
<style>${styles}</style></head>
<body>
<header>
  <div class="mast">WORLD PRESS RADAR</div>
  <h1>${title}</h1>
  <div class="edition">${report ? escape(report.issue + ' · ' + report.scope) : '지면 ' + clips.length + '건'}</div>
</header>
<div class="desk">
  <nav aria-label="전자책 목차" id="contents">
    <div class="index"><label for="query">목차</label><output id="count" for="query"></output></div>
    <input type="search" id="query" placeholder="매체, 제목, 요약 검색" aria-label="전자책에서 검색" autocomplete="off">
    <div class="entries">${pages.map(entryMarkup).join('')}<p id="empty" hidden>검색 결과가 없습니다.</p></div>
  </nav>
  <main id="paper" tabindex="0" aria-label="선택한 쪽">
    ${report ? '<div class="info">' + escape(report.totals) +
      '<br>' + escape(report.period) + '<br>' + escape(report.created) + '</div>' : ''}
    ${pages.map(pageMarkup).join('')}
  </main>
</div>
<div class="tools" role="group" aria-label="읽기 도구">
  <button id="menu" aria-controls="contents" aria-expanded="false">목차</button>
  <div class="group">
    <button id="prev" aria-label="이전 쪽" title="이전 쪽 (←)">‹</button>
    <span id="position" role="status" aria-atomic="true"></span>
    <button id="next" aria-label="다음 쪽" title="다음 쪽 (→)">›</button>
  </div>
  <div class="group">
    <button id="out" aria-label="축소">−</button>
    <button id="scale" aria-label="원래 크기로" title="원래 크기로">100%</button>
    <button id="in" aria-label="확대">+</button>
  </div>
  <button id="print">인쇄</button>
</div>
${embedded?'':'<script>'+reader+'</script>'}</body></html>`;
}

// The document remains readable and printable as a continuous issue without JavaScript.
const styles = `
:root{--ink:#133749;--muted:#516975;--teal:#006960;--line:#d6dfde;--zoom:100%}
*{box-sizing:border-box;min-width:0}
body{margin:0;color:var(--ink);background:#edf2f1;font:15px/1.55 system-ui,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;word-break:keep-all;overflow-wrap:anywhere}
button,input{font:inherit;color:inherit;background:white;border-radius:8px;border:1px solid var(--line);min-height:40px;padding:6px 11px}
button{cursor:pointer;font-weight:600}
button:hover:enabled{background:#e3f2ee;color:var(--teal)}
button:disabled{opacity:.42;cursor:default}
:focus-visible{outline:3px solid #01847a;outline-offset:-3px}
header{background:var(--ink);padding:16px clamp(16px,3vw,36px);color:white;display:grid;gap:3px 24px;align-items:center;grid-template-columns:1fr auto}
.mast{grid-column:1/-1;color:#8bdacf;font-size:10px;letter-spacing:.19em;font-weight:750}
h1,h2,p{margin:0}
h1{font-size:clamp(18px,2.4vw,25px);line-height:1.35;letter-spacing:-.04em}
.edition{font-size:13px;color:#d0e2e8}
main{padding:20px clamp(12px,2.7vw,36px)}
.info,article{max-width:940px;margin:0 auto 16px}
.info{font-size:13px;color:var(--muted);line-height:1.75}
.info::first-line{color:var(--ink);font-weight:650}
article{background:white;box-shadow:0 5px 22px #1337490a;border:1px solid var(--line);border-radius:10px;padding:clamp(18px,4vw,56px);font-size:var(--zoom)}
.rubric{color:var(--teal);display:flex;align-items:center;gap:8px;font-size:.86em;font-weight:750;border-top:3px solid;padding:14px 0}
.rubric span{margin-left:auto;font-variant-numeric:tabular-nums}
strong{display:inline-block;padding:1px 5px;border-radius:4px;background:#ffebe3;color:#932e0c;font-size:12px}
h2{font:700 2em/1.4 Georgia,"AppleMyungjo","Batang",serif;letter-spacing:-.04em}
.detail,footer{color:var(--muted);font-size:.92em;margin-top:10px}
.summary{white-space:pre-wrap;font-size:1.23em;color:#1d3542;margin-top:1.4em;line-height:1.9}
footer{border-top:1px solid var(--line);padding-top:16px;margin-top:2em}
.address{margin-top:6px;word-break:break-all}
bdi{user-select:all;color:var(--teal)}
img{width:var(--zoom);display:block;margin:20px auto 0}
nav,.tools,#menu{display:none}
@media screen{
  .ready{height:100vh;height:100dvh;display:grid;grid-template-rows:auto 1fr auto;overflow:hidden}
  .ready header{max-height:23vh;overflow:auto}
  .ready .desk{display:grid;grid-template-columns:clamp(255px,25vw,350px) 1fr;min-height:0}
  .ready main{overflow:auto}
  .ready article:not(.current){display:none}
  .ready nav{display:flex;flex-direction:column;background:white;border-right:1px solid var(--line);min-height:0;padding:16px 14px 0}
  .index,.tools,.group{display:flex;align-items:center;justify-content:space-between;gap:8px}
  .index{font-weight:700;margin-bottom:10px}
  output{color:var(--teal);font-size:13px}
  input{font-size:16px;background:#f5f8f7;width:100%}
  .entries{overflow:auto;margin:12px -6px 0;padding:0 6px 16px}
  .entry[hidden]{display:none}
  .entry{display:grid;grid-template-columns:auto 1fr;gap:12px;width:100%;border:0;text-align:left;padding:14px 10px;overflow-wrap:anywhere}
  .entry>span:first-child{color:var(--teal);font-size:13px;font-variant-numeric:tabular-nums}
  small{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;font-weight:400;font-size:13px;color:var(--muted);margin-top:5px;overflow:hidden}
  .entry[aria-current]{background:#e3f2ee;box-shadow:inset 3px 0 var(--teal)}
  #empty{text-align:center;color:var(--muted);padding:24px 0}
  .ready .tools{display:flex;justify-content:center;gap:clamp(16px,4vw,60px);background:white;border-top:1px solid var(--line);padding:10px 8px max(10px,env(safe-area-inset-bottom))}
  .group{gap:0;font-variant-numeric:tabular-nums}
  .group button{font-size:22px;line-height:1;min-width:40px}
  #scale,#position{font-size:14px;text-align:center;border:none;padding:0 10px}
  #position{min-width:86px}
  @media(max-width:720px){
    header{display:block;padding:10px 14px}
    .mast{display:none}
    .edition{font-size:12px;margin-top:3px}
    .ready .desk{display:block}
    .ready main,.ready nav{height:100%}
    .ready nav,.ready .open main{display:none}
    .ready .open nav{display:flex}
    .ready .tools{gap:3px;justify-content:space-around;padding-inline:3px;font-size:13px}
    #menu{display:block}
    .tools button{padding:4px 6px;min-width:32px}
    #position,#scale{font-size:12px;padding:0 3px;min-width:0;white-space:nowrap}
    h2{font-size:1.55em}
    main{padding:12px 8px}
    .info{font-size:12px;padding-inline:5px}
  }
}
@page{size:A4;margin:14mm}
@media print{
  body,header{display:block;background:white;color:#111}
  header,main{padding:0}
  .mast,.edition{color:#333}
  .info{margin:4mm 0}
  article{padding:0;border:none;box-shadow:none;font-size:11pt;break-before:page}
  article:first-of-type{break-before:auto}
  img{width:auto;max-width:100%;max-height:210mm;object-fit:contain;break-inside:avoid}
  .rubric,h2,.detail{break-after:avoid}
}
`;

// Self-contained because downloaded editions must run without any server or vendor bundle.
// The in-app frame has scripts disabled and receives these controls from the host on load.
export function installReader(window:Window) {
  const document=window.document;
  const byId = (id:string) => document.getElementById(id)!;
  const pages = Array.from(document.querySelectorAll('article'));
  const entries = Array.from(document.querySelectorAll<HTMLElement>('.entry'));
  const desk = document.querySelector('.desk')!;
  const paper = byId('paper');
  const query = byId('query') as HTMLInputElement;
  const menu = byId('menu');
  const mobile = window.matchMedia('(max-width:720px)');
  let index = 0, zoom = 100;
  function contents(show:boolean) {
    desk.classList.toggle('open', show);
    menu.setAttribute('aria-expanded', String(show));
    menu.textContent = show ? '본문' : '목차';
    if (show) query.focus();
  }
  function select(next:number) {
    if (next < 0 || next >= pages.length) return;
    pages[index].classList.remove('current');
    entries[index].removeAttribute('aria-current');
    index = next;
    pages[index].classList.add('current');
    entries[index].setAttribute('aria-current', 'page');
    contents(false);
    entries[index].scrollIntoView({block:'nearest'});
    paper.scrollTo(0,0);
    byId('position').textContent = (index+1) + ' / ' + pages.length;
    (byId('prev') as HTMLButtonElement).disabled = index === 0;
    (byId('next') as HTMLButtonElement).disabled = index === pages.length-1;
  }
  function resize(value:number) {
    zoom = Math.max(75,Math.min(250,value));
    document.body.style.setProperty('--zoom', zoom+'%');
    byId('scale').textContent = zoom+'%';
    (byId('out') as HTMLButtonElement).disabled = zoom === 75;
    (byId('in') as HTMLButtonElement).disabled = zoom === 250;
  }
  function filter() {
    const value = query.value.trim().toLowerCase();
    let count = 0;
    entries.forEach((entry,i) => {
      entry.hidden = !pages[i].textContent.toLowerCase().includes(value);
      if (!entry.hidden) count++;
    });
    byId('count').textContent = count + ' / ' + pages.length + '쪽';
    byId('empty').hidden = count !== 0;
  }
  entries.forEach((entry,i) => entry.onclick = () => { select(i); paper.focus(); });
  query.oninput = filter;
  menu.onclick = () => contents(!desk.classList.contains('open'));
  byId('prev').onclick = () => select(index-1);
  byId('next').onclick = () => select(index+1);
  byId('in').onclick = () => resize(zoom+25);
  byId('out').onclick = () => resize(zoom-25);
  byId('scale').onclick = () => resize(100);
  byId('print').onclick = () => window.print();
  document.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (event.key === 'Escape') {
      if (query.value) { query.value = ''; filter(); }
      else if (desk.classList.contains('open')) { contents(false); menu.focus(); }
      else if (window.parent !== window) window.parent.postMessage('press-ebook:close','*');
      event.preventDefault();
      return;
    }
    if (event.target === query) {
      if (event.key === 'Enter') entries.find(entry => !entry.hidden)?.click();
      return;
    }
    if (event.key === 'ArrowLeft') select(index-1);
    else if (event.key === 'ArrowRight') select(index+1);
    else if (event.key === 'Home') select(0);
    else if (event.key === 'End') select(pages.length-1);
    else if (event.key === '+' || event.key === '=') resize(zoom+25);
    else if (event.key === '-') resize(zoom-25);
    else if (event.key === '0') resize(100);
    else if (event.key === '/') { if (mobile.matches) contents(true); query.focus(); }
    else return;
    event.preventDefault();
  });
  let start:Touch|null = null;
  paper.addEventListener('touchstart', e => { start = e.touches.length === 1 ? e.touches[0] : null; });
  paper.addEventListener('touchend', e => {
    if (!start || paper.scrollWidth > paper.clientWidth || !window.getSelection()?.isCollapsed) return;
    const dx = e.changedTouches[0].clientX - start.clientX;
    const dy = e.changedTouches[0].clientY - start.clientY;
    start = null;
    if (Math.abs(dx) > Math.max(55,Math.abs(dy)*2)) select(index+(dx < 0 ? 1 : -1));
  });
  document.body.className = 'ready';
  filter();
  select(0);
}
