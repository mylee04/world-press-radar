import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseRssOrAtom } from './parsers';

// Private pilot only. The atlas can disable a reviewed URL, never add a fetch target.
const feeds = [
  ['US', 'en', 'The New York Times - World', 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml'],
  ['CN', 'zh', 'China News Service - World', 'https://www.chinanews.com.cn/rss/world.xml'],
  ['JP', 'ja', 'Mainichi Flash', 'https://mainichi.jp/rss/etc/mainichi-flash.rss'],
  ['DE', 'de', 'Der Spiegel', 'https://www.spiegel.de/schlagzeilen/index.rss'],
  ['GB', 'en', 'BBC Asia', 'https://feeds.bbci.co.uk/news/world/asia/rss.xml'],
  ['FR', 'fr', 'Le Figaro (International)', 'https://www.lefigaro.fr/rss/figaro_international.xml'],
  ['ES', 'es', 'EL PAÍS - Internacional', 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/internacional/portada'],
  ['ID', 'id', 'ANTARA - Dunia (Internasional)', 'https://www.antaranews.com/rss/dunia-internasional.xml'],
  ['TW', 'zh', 'CNA 國際', 'https://feeds.feedburner.com/rsscna/intworld'],
  ['TW', 'zh', 'Liberty Times 國際', 'https://news.ltn.com.tw/rss/world.xml'],
  ['TH', 'th', 'The Standard (Top Media)', 'https://thestandard.co/feed/'],
  ['SG', 'en', 'CNA Asia', 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6511'],
  ['SG', 'ms', 'BERITA Mediacorp', 'https://berita.mediacorp.sg/api/v1/rss-outbound-feed?_format=xml'],
  ['QA', 'en', 'Al Jazeera', 'https://www.aljazeera.com/xml/rss/all.xml'],
  ['VN', 'vi', 'VnExpress - The Gioi', 'https://vnexpress.net/rss/the-gioi.rss'],
] as const;

type Feed = (typeof feeds)[number];
type Atlas = {
  countries: { code: string; feeds: { name: string; url?: string | null; enabled?: boolean }[] }[];
};
type Headline = {
  title: string;
  url: string;
  source: string;
  sourceCountry: string;
  language: string;
  country: string;
  snippet: string;
  publicationDatetime: string;
};
type FeedResult = { items: Headline[]; status: string };

const MAX_BYTES = 1_048_576;
const MAX_AGE_MS = 72 * 60 * 60 * 1000;

// The general parser can infer a date from the URL. Require explicit, zoned
// publication timestamps for monitoring so an old page is never newly dated.
function parseHeadlines(xml: string, [sourceCountry, language, source]: Feed, now: number): FeedResult {
  const feed = xml.replace(/<!--[\s\S]*?-->|<\?xml[^>]*\?>/gi, '').trim();
  if (!/^<(rss|rdf:RDF)\b[\s\S]*<\/\1>$/i.test(feed)) {
    return {items: [], status: 'invalid_feed'};
  }
  const found: Headline[] = [];
  for (const match of feed.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/gi)) {
    const date = match[0].match(/<(pubDate|dc:date)\b[^>]*>([^<>]+)<\/\1>/i)?.[2]?.trim();
    if (!date || !/(?:Z|GMT|UTC|[+-]\d\d:?\d\d)$/i.test(date)) continue;
    const published = Date.parse(date);
    if (!Number.isFinite(published) || published > now || now - published > MAX_AGE_MS) continue;
    const [item] = parseRssOrAtom(match[0], 1);
    if (!item?.title || item.title.length > 1000 || !/^https?:\/\//i.test(item.link)) continue;
    let url: URL;
    try { url = new URL(item.link); } catch { continue; }
    if (url.username || url.password) continue;
    found.push({
      title: item.title, url: url.href, source, sourceCountry, language, country: '', snippet: '',
      publicationDatetime: new Date(published).toISOString(),
    });
  }
  found.sort((a, b) => b.publicationDatetime.localeCompare(a.publicationDatetime));
  const seen = new Set<string>();
  const items = found.filter(row => {
    if (seen.has(row.url)) return false;
    seen.add(row.url);
    return true;
  }).slice(0, 30);
  return {items, status: items.length ? 'ok' : 'empty'};
}

async function readFeed(feed: Feed): Promise<FeedResult> {
  const signal = AbortSignal.timeout(8000);
  try {
    const response = await fetch(feed[3], {
      redirect: 'manual', signal, credentials: 'omit',
      headers: { 'User-Agent': 'WorldPressRadar/1.0 (+https://app.worldpressradar.com)' },
    });
    if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > MAX_BYTES) {
      await response.body?.cancel();
      return {items: [], status: response.status !== 200 ? 'http_' + response.status : response.body ? 'too_large' : 'invalid_feed'};
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', {fatal:true});
    let size = 0;
    let xml = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) return {items: [], status: 'too_large'};
        xml += decoder.decode(value, {stream: true});
      }
      // Two publishers label their valid RSS/RDF responses as text/html.
      return parseHeadlines(xml + decoder.decode(), feed, Date.now());
    } finally {
      await reader.cancel().catch(() => {});
    }
  } catch {
    return {items: [], status: signal.aborted ? 'timeout' : 'error'};
  }
}

export async function collectForeignRss() {
  const atlas: Atlas = JSON.parse(await readFile(resolve(process.cwd(), 'data/rss-atlas.json'), 'utf8'));
  const results: FeedResult[] = [];
  let index = 0;
  async function worker() {
    while (index < feeds.length) {
      const n = index++;
      const [country, , source, url] = feeds[n];
      const enabled = atlas.countries.find(c => c.code === country)?.feeds.some(
        row => row.url === url && row.name === source && row.enabled !== false,
      );
      results[n] = enabled ? await readFeed(feeds[n]) : { items: [], status: 'disabled' };
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return {
    items: results.flatMap(r => r.items),
    feeds: feeds.map(([country, , source], n) => ({
      source, country, status: results[n].status, count: results[n].items.length,
    })),
  };
}
