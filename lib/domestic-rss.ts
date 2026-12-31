import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { normalizeHtmlText } from './html-entities';
import type { Article } from './foreign-monitor';

import { domesticPublishers as feeds, type Feed } from './domestic-publishers';

export const domesticFeedCount = feeds.length;
const maxAge = 72 * 60 * 60 * 1000;
const maxBytes = 2 * 1024 * 1024;
const minimum=50;
const usualCeiling=150;
const maximum=300;
// Only bursts since an existing cursor may use the shared overflow budget.
const burstBudget=600;
const parallelism=6;
type Result = {items: Article[]; status: string; remaining?:string[]; retried?:boolean};
type Marker = {source:string;newestAt?:string|null;cursor?:string};
const unavailable = (status: string): Result => ({items: [], status});

function tag(body: string, name: string) {
  const value = body.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i'))?.[1];
  if (!value) return '';
  return normalizeHtmlText(value).replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1').trim();
}

function publicationTime(value: string, localTime: boolean) {
  if (localTime && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) {
    const iso = value.replace(' ', 'T');
    const time = Date.parse(iso + '+09:00');
    if (Number.isFinite(time) && new Date(time + 9 * 3600000).toISOString().slice(0, 19) === iso) return time;
    return NaN;
  }
  if (!/\d\d:\d\d(?::\d\d(?:\.\d+)?)? *(?:Z|GMT|UTC|[+-]\d\d:?\d\d)$/i.test(value)) return NaN;
  return Date.parse(value);
}

type Headline={stamp:string;title:string;link:string};

// Only inspect the public listing. Never follow an article or parse a summary.
function* listedHeadlines(feed:Feed,raw:string):Generator<Headline> {
  const html=raw.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
  const mobile=feed.url.endsWith('/b.html');
  const entries=mobile ? /<a\s+href=['"](\/a\.html\?uid=\d+(?:&sc=&sc2=)?)['"][^>]*>([\s\S]*?)<\/a>/gi :
    /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  for(const match of html.matchAll(entries)) {
    const body=mobile?match[2]:match[1];
    let subject:RegExpMatchArray|null;
    let date:RegExpMatchArray|null;
    let path:string|undefined;
    if(mobile) {
      subject=body.match(/<span class=['"]main_title['"]>([^<]+)<\/span>/i);
      date=body.match(/<span class=['"]etc['"]>(\d{4}\.\d\d\.\d\d) \[(\d\d:\d\d)\]<\/span>/i);
      path=match[1].split('&')[0];
    } else if(feed.articleHost==='www.ekn.kr') {
      subject=body.match(/<h1 class=['"]news-list-title['"]>([^<]+)<\/h1>/i);
      date=body.match(/<span class=['"]news-list-date_info['"][^>]*>(\d{4}\.\d\d\.\d\d) (\d\d:\d\d)</i);
      path=body.match(/<a href=['"]\/\/www\.ekn\.kr(\/web\/view\.php\?key=\d+)['"]/i)?.[1];
    } else if(feed.articleHost==='www.newspim.com') {
      subject=body.match(/<strong class="subject">\s*<a href="\/news\/view\/\d+">([^<]+)<\/a>/i);
      date=body.match(/<span class="date">(\d{4}-\d\d-\d\d) (\d\d:\d\d)<\/span>/i);
      path=subject?.[0].match(/href="([^"]+)"/)?.[1];
    } else continue;
    if(!subject||!date||!path)continue;
    yield {stamp:date[1].replaceAll('.','-')+' '+date[2]+':00',
      title:normalizeHtmlText(subject[1]).trim(),link:'https://'+feed.articleHost+path};
  }
}

function* xmlHeadlines(feed:Feed,xml:string):Generator<Headline> {
  const isMap=feed.kind==='sitemap';
  const entry=isMap?/<url\b[^>]*>([\s\S]*?)<\/url>/gi:/<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  for(const [,body] of xml.matchAll(entry)) {
    // JTBC uses unprefixed children in news:news. Do not pick up image titles.
    const jtbc=isMap&&feed.articleHost==='news.jtbc.co.kr'
      ? body.match(/<news:news\b[^>]*>([\s\S]*?)<\/news:news>/i)?.[1] : undefined;
    yield {
      stamp:isMap ? tag(body,'news:publication_date') || tag(jtbc||'','publication_date') : tag(body,'pubDate') || tag(body,'dc:date'),
      title:isMap ? tag(body,'news:title') || tag(jtbc||'','title') : tag(body,'title'),
      link:tag(body,isMap?'loc':'link'),
    };
  }
}

function readEntries(feed: Feed, raw: string, now: number): Result {
  const doc=raw.replace(/<!--[\s\S]*?-->|<\?xml[^>]*\?>/gi,'').trim();
  const listing=feed.kind==='html';
  const valid=listing ? /<html\b/i.test(doc) : feed.kind==='sitemap' ?
    /^<urlset\b[\s\S]*<\/urlset>$/i.test(doc) : /^<rss\b[\s\S]*<\/rss>$/i.test(doc);
  if(!valid || (!listing && /<!DOCTYPE/i.test(doc)))return unavailable('invalid_feed');
  const entries=listing?listedHeadlines(feed,doc):xmlHeadlines(feed,doc);
  const found = new Map<string, Article>();
  let parsed=false;
  for (const {stamp,title,link} of entries) {
    parsed=true;
    const time = publicationTime(stamp, feed.localTime);
    if (!Number.isFinite(time) || time > now || now - time > maxAge) continue;
    if (!title || title.length > 1000 || !/[가-힣]/.test(title)) continue;
    if (!/^https?:\/\//i.test(link) || link.length > 2048) continue;
    let url: URL;
    try { url = new URL(link); } catch { continue; }
    if (url.hostname !== feed.articleHost || url.port || url.username || url.password || url.pathname === '/') continue;
    url.hash = '';
    const publicationDatetime = new Date(time).toISOString();
    const existing = found.get(url.href);
    if (existing && existing.publicationDatetime >= publicationDatetime) continue;
    found.set(url.href, {
      title, publicationDatetime, url: url.href, source: feed.source,
      sourceCountry: 'KR', language: 'ko', country: '', snippet: '',
    });
  }
  if(listing&&!parsed)return unavailable('invalid_feed');
  const sorted = [...found.values()].sort((a,b) => b.publicationDatetime.localeCompare(a.publicationDatetime));
  const items=sorted.slice(0,maximum);
  // Share only timestamps beyond the upper bound, never additional article material.
  if(sorted.length>maximum)return {items,status:'ok',remaining:sorted.slice(maximum).map(r=>r.publicationDatetime)};
  return {items, status: items.length ? 'ok' : 'empty'};
}

async function readFeed(feed: Feed): Promise<Result> {
  const signal = AbortSignal.timeout(6500);
  try {
    const response = await fetch(feed.url, {
      redirect: 'manual', credentials: 'omit', signal,
      headers: {'User-Agent': 'WorldPressRadar/1.0 (+https://app.worldpressradar.com)'},
    });
    if (!response.body || response.status !== 200 || Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();
      return unavailable(response.status !== 200 ? 'http_' + response.status : response.body ? 'too_large' : 'invalid_feed');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', {fatal: true});
    let bytes = 0;
    let xml = '';
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > maxBytes) return unavailable('too_large');
        xml += decoder.decode(value, {stream: true});
      }
      return readEntries(feed, xml + decoder.decode(), Date.now());
    } finally {
      await reader.cancel().catch(() => {});
    }
  } catch (err) {
    if (err instanceof TypeError && (err as NodeJS.ErrnoException).code==='ERR_ENCODING_INVALID_ENCODED_DATA') {
      return unavailable('invalid_feed');
    }
    return unavailable(signal.aborted ? 'timeout' : 'error');
  }
}

type Atlas = {countries: {code: string; feeds: {url?: string; sitemapUrl?: string; enabled?: boolean}[]}[]};

export async function fetchDomesticFeeds() {
  const atlas: Atlas = JSON.parse(await readFile(resolve('data/rss-atlas.json'), 'utf8'));
  const kr = atlas.countries.find(c => c.code === 'KR');
  if (!kr) throw Error('국내 매체 설정을 확인하세요.');
  const blocked = new Set(kr.feeds.filter(row => row.enabled === false).flatMap(row => [row.url,row.sitemapUrl]));
  const results: Result[] = [];
  const checked: string[] = [];
  let index = 0;
  async function worker() {
    while (index < feeds.length) {
      const n = index++;
      const feed = feeds[n];
      results[n] = blocked.has(feed.url) ? unavailable('disabled') : await readFeed(feed);
      checked[n] = new Date().toISOString();
    }
  }
  await Promise.all(Array.from({length:parallelism}, worker));
  // Allow two batches of transient failures. Avoid amplifying a wider outage.
  const retry = results.flatMap(({status},n) => status==='timeout'||status==='error' ? [n] : []);
  if(retry.length<=2*parallelism){
    for(let i=0;i<retry.length;i+=parallelism){
      await Promise.all(retry.slice(i,i+parallelism).map(async n=>{
        results[n]={...await readFeed(feeds[n]),retried:true};
        checked[n]=new Date().toISOString();
      }));
    }
  }
  return feeds.map(({source},n)=>({source,checkedAt:checked[n],...results[n]}));
}

// Keep cursors on the watch. Two profiles can share the HTTP fetch, but start at
// different times. A failed feed must never erase the last successful boundary.
export function domesticWindow(results:Awaited<ReturnType<typeof fetchDomesticFeeds>>,prior:Marker[]=[]){
  const previous=new Map(prior.map(f=>[f.source,f.cursor||f.newestAt]));
  const items:Article[]=[];
  let extra=burstBudget;
  const feeds=results.map(({source,status,checkedAt,items:available,remaining=[],retried})=>{
    const last=previous.get(source);
    const newestAt=available[0]?.publicationDatetime??null;
    const since=last?available.filter(a=>a.publicationDatetime>=last).length:0;
    const limit=Math.max(minimum,since);
    const rows=available.slice(0,Math.min(limit,usualCeiling+extra));
    extra-=Math.max(0,rows.length-usualCeiling);
    items.push(...rows);
    // The source may have rotated its own listing before the prior boundary.
    // Give deferred rows a chance to be picked up on the next normal poll.
    // Beyond the source limit no retry can recover data from this response.
    const deferred=Math.max(0,since-rows.length);
    const overflow=deferred+(last?remaining.filter(t=>t>=last).length:0);
    const cursor=deferred?last??undefined:newestAt&&(!last||newestAt>last)?newestAt:last??undefined;
    const oldest=remaining.at(-1)??available.at(-1)?.publicationDatetime;
    const gap=!!(last&&oldest&&oldest>last);
    return {source,country:'KR',status,count:rows.length,checkedAt,newestAt,cursor,overflow,gap,...(retried?{retried}: {})};
  });
  return {items,feeds};
}

export async function collectDomesticRss(){
  return domesticWindow(await fetchDomesticFeeds());
}
