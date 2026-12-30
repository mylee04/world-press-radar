type Article = {
  title: string;
  url: string;
  publicationDatetime: string;
  language?: string | null;
  id?: string | number;
};

export type ForeignStory<T> = {
  /** First observed publication in this selection, not a verified original. */
  lead: T;
  members: T[];
  reason: 'single' | 'url' | 'headline' | 'mixed';
};

const headlineWindowMs = 24 * 60 * 60 * 1000;
const trackingKeys = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_content', 'utm_term',
  'utm_source_platform', 'utm_creative_format', 'utm_marketing_tactic',
  'gclid', 'dclid', 'fbclid', 'msclkid', 'twclid', 'mc_cid', 'mc_eid', 'gbraid', 'wbraid',
]);

/**
 * Comparison key only. Keep the supplied link for citations. Unlike the ingestion
 * ID, retain ref, output, trailing slashes and fragments that can select content.
 */
export function canonicalArticleUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return '';
    for (const key of new Set(parsed.searchParams.keys())) {
      if (trackingKeys.has(key.toLowerCase())) parsed.searchParams.delete(key);
    }
    parsed.searchParams.sort();
    return parsed.href;
  } catch {
    return '';
  }
}

// Normalize wire formatting, not the substance of the story. Keep numbers,
// monetary symbols, question marks, negations and word order in the key.
function headlineKey(article: Article): string {
  const language = article.language?.trim().toLowerCase().split(/[-_]/)[0] || 'und';
  const title = article.title.normalize('NFKC').toLowerCase().trim()
    .replace(/^(?:breaking(?: news)?|update(?: \d+)?|reuters)\s*[:\-]\s*/u, '')
    .replace(/\s+[|\-]\s*(?:reuters|ap news|associated press|afp)$/u, '')
    .replace(/[‘’]/gu, "'")
    .replace(/["“”«»「」『』、。:;!()\[\]]+|[.,](?!\d)/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const letters = title.match(/\p{L}/gu)?.length ?? 0;
  const minimum = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Thai}\p{Script=Katakana}\p{Script=Hiragana}]/u.test(title) ? 12 : 24;
  if (letters < minimum || /^https?:/i.test(article.title.trim())) return '';
  if (language === 'ko') {
    // Only neutral wire labels and differences in spacing or quotation style.
    // Substantive changes, questions and numeric differences remain distinct.
    const compact=title.replace(/^(?:속보|종합|사진|포토)\s+/u,'')
      .replace(/['’‘·…\s]/gu,'');
    if((compact.match(/\p{L}/gu)?.length??0)<12) return '';
    return 'ko:'+compact;
  }
  return language + ':' + title;
}

// Unzoned publication times depend on the browser's timezone and cannot
// establish which of two publications came first.
function publicationTime(value: string): number {
  const time = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : Infinity;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Preserve every article as review evidence. Same URL is an identity hint,
 * matching headlines across URLs are only possible republications. Anchor the
 * time window to the lead so a chain of reprints cannot extend it indefinitely.
 */
export function groupForeignStories<T extends Article>(items: readonly T[]): ForeignStory<T>[] {
  const rows = items.map(item => ({
    item,
    time: publicationTime(item.publicationDatetime),
    key: canonicalArticleUrl(item.url),
  })).sort((a, b) =>
    a.time - b.time ||
    compareText(a.key, b.key) ||
    compareText(a.item.url, b.item.url) ||
    compareText(a.item.title, b.item.title) ||
    compareText(String(a.item.id ?? ''), String(b.item.id ?? ''))
  );

  type Entry = { first: number; latest: number; story: ForeignStory<T> };
  const groups: Entry[] = [];
  const urls = new Map<string, Entry>();
  const headlines = new Map<string, Entry>();
  for (const { item, time, key } of rows) {
    const sameUrl = key && urls.get(key);
    const headline = key && Number.isFinite(time) && !sameUrl ? headlineKey(item) : '';
    const candidate = headline && headlines.get(headline);
    let entry = sameUrl || (candidate && time - candidate.first <= headlineWindowMs ? candidate : undefined);
    if (entry) {
      const reason = sameUrl ? 'url' : 'headline';
      const { story } = entry;
      story.reason = story.reason === 'single' || story.reason === reason ? reason : 'mixed';
      story.members.push(item);
      if (Number.isFinite(time)) entry.latest = time;
    } else {
      entry = {
        first: time,
        latest: Number.isFinite(time) ? time : -Infinity,
        story: { lead: item, members: [item], reason: 'single' },
      };
      groups.push(entry);
      if (headline) headlines.set(headline, entry);
    }
    if (key) urls.set(key, entry);
  }
  return groups.sort((a, b) => b.latest - a.latest).map(entry => entry.story);
}
