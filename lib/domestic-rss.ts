import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { normalizeHtmlText } from './html-entities';
import type { Article } from './foreign-monitor';

type Feed = {
  source: string;
  url: string;
  kind: 'rss' | 'sitemap';
  articleHost: string;
  localTime: boolean;
};

function rss(source: string, url: string, articleHost = new URL(url).hostname, localTime = false): Feed {
  return {source, url, articleHost, kind: 'rss', localTime};
}

function sitemap(source: string, url: string): Feed {
  return {...rss(source, url), kind: 'sitemap'};
}

// These Korean publishers supply local YYYY-MM-DD HH:mm:ss timestamps without an offset.
function localRss(source: string, host: string, path = '/rss/allArticle.xml') {
  return rss(source, 'https://' + host + path, host, true);
}

// Fixed, reviewed publisher endpoints for internal headline monitoring. No customer
// URL input, article requests, sitemap traversal, broadcast streams or print editions.
const feeds: Feed[] = [
  rss('동아일보', 'https://rss.donga.com/total.xml', 'www.donga.com'),
  rss('서울신문', 'https://www.seoul.co.kr/xml/rss/rss_top.xml'),
  rss('세계일보', 'https://www.segye.com/Articles/RSSList/segye_recent.xml'),
  sitemap('중앙일보', 'https://www.joongang.co.kr/sitemap/latest-articles'),
  sitemap('경향신문', 'https://www.khan.co.kr/sitemap/latest-articles.xml'),
  sitemap('조선일보', 'https://www.chosun.com/arc/outboundfeeds/news-sitemap/?outputType=xml'),
  rss('뉴시스', 'https://www.newsis.com/RSS/sokbo.xml'),
  rss('한국경제', 'https://www.hankyung.com/feed/economy'),
  rss('매일경제', 'https://www.mk.co.kr/rss/50400012/'),
  rss('아주경제', 'https://rss.ajunews.com/sokbo.xml', 'www.ajunews.com'),
  rss('SBS', 'https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=03&plink=RSSREADER'),
  sitemap('KBS', 'https://news.kbs.co.kr/sitemap/recentNewsList.xml'),
  localRss('프레시안', 'www.pressian.com', '/api/v3/site/rss/news'),
  localRss('미디어오늘', 'www.mediatoday.co.kr'),
  localRss('국제뉴스', 'www.gukjenews.com'),

  localRss('경기신문', 'www.kgnews.co.kr', '/data/rss/news.xml'),
  localRss('중부일보', 'www.joongboo.com'),
  localRss('경기도민일보', 'www.kgdm.co.kr'),
  localRss('경기타임스', 'www.ggtimes.co.kr'),
  localRss('경기종합신문', 'www.gyunggijh.co.kr'),
  localRss('용인시민신문', 'www.yongin21.co.kr'),
  localRss('파주타임스', 'www.pajutimes.com'),
  localRss('인천일보', 'www.incheonilbo.com'),
  localRss('인천투데이', 'www.incheontoday.com'),
  localRss('인천in', 'www.incheonin.com'),
  localRss('강원도민일보', 'www.kado.net'),
  localRss('충청일보', 'www.ccdailynews.com'),
  localRss('충청투데이', 'www.cctoday.co.kr'),
  localRss('충북일보', 'www.inews365.com', '/data/rss/news.xml'),
  localRss('대전일보', 'www.daejonilbo.com'),
  localRss('중부매일', 'www.jbnews.com'),
  localRss('금강일보', 'www.ggilbo.com'),
  localRss('세종의소리', 'www.sjsori.com'),
  rss('전북일보', 'https://www.jjan.kr/news/rssAll'),
  localRss('전민일보', 'www.jeonmin.co.kr'),
  localRss('남도일보', 'www.namdonews.com'),
  localRss('광주in', 'www.gwangjuin.com'),
  localRss('경북일보', 'www.kyongbuk.co.kr'),
  localRss('대구신문', 'www.idaegu.co.kr'),
  localRss('경남도민일보', 'www.idomin.com'),
  localRss('뉴스경남', 'www.newsgn.com'),
  localRss('울산신문', 'www.ulsanpress.net'),
  localRss('제주일보', 'www.jejunews.com'),
  localRss('제주의소리', 'www.jejusori.net'),
];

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
  } catch {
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
  let index = 0;
  async function worker() {
    while (index < feeds.length) {
      const n = index++;
      const feed = feeds[n];
      results[n] = blocked.has(feed.url) ? unavailable('disabled') : await readFeed(feed);
    }
  }
  await Promise.all(Array.from({length: 6}, worker));
  return {
    items: results.flatMap(result => result.items),
    feeds: feeds.map(({source},n) => ({source, country:'KR', status:results[n].status, count:results[n].items.length})),
  };
}
