import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { normalizeHtmlText } from './html-entities';
import type { Article } from './foreign-monitor';

import { domesticPublishers as feeds, type Feed } from './domestic-publishers';

export const domesticFeedCount = feeds.length;
const maxAge = 72 * 60 * 60 * 1000;
const maxBytes = 2 * 1024 * 1024;
type Result = {items: Article[]; status: string};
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

function readEntries(feed: Feed, raw: string, now: number): Result {
  const xml = raw.replace(/<!--[\s\S]*?-->|<\?xml[^>]*\?>/gi, '').trim();
  const isMap = feed.kind === 'sitemap';
  const valid = isMap ? /^<urlset\b[\s\S]*<\/urlset>$/i : /^<rss\b[\s\S]*<\/rss>$/i;
  if (!valid.test(xml) || /<!DOCTYPE/i.test(xml)) return unavailable('invalid_feed');
  const entry = isMap ? /<url\b[^>]*>([\s\S]*?)<\/url>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  const found = new Map<string, Article>();
  for (const [,body] of xml.matchAll(entry)) {
    const stamp = isMap ? tag(body, 'news:publication_date') : tag(body, 'pubDate') || tag(body, 'dc:date');
    const time = publicationTime(stamp, feed.localTime);
    if (!Number.isFinite(time) || time > now || now - time > maxAge) continue;
    const title = tag(body, isMap ? 'news:title' : 'title');
    if (title.length > 1000 || !/[가-힣]/.test(title)) continue;
    const link = tag(body, isMap ? 'loc' : 'link');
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
  const items = [...found.values()].sort((a,b) => b.publicationDatetime.localeCompare(a.publicationDatetime)).slice(0,30);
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

export async function collectDomesticRss() {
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
  await Promise.all(Array.from({length: 6}, worker));
  // Retry isolated connection failures once. Skip a second wave in a wider outage.
  const retry = results.flatMap(({status},n) => status==='timeout'||status==='error' ? [n] : []);
  if (retry.length<=6) await Promise.all(retry.map(async n=>{
    results[n]=await readFeed(feeds[n]);
    checked[n]=new Date().toISOString();
  }));
  return {
    items: results.flatMap(result => result.items),
    feeds: feeds.map(({source},n) => ({source, country:'KR', status:results[n].status, count:results[n].items.length,
      checkedAt:checked[n], newestAt:results[n].items[0]?.publicationDatetime??null})),
  };
}
