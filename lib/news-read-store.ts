import type { NewsApiItem } from '@/lib/news-api';
import type { Pool } from 'pg';
import { toKeywordPattern } from '@/lib/news-keywords';
import type { NewsSection } from '@/lib/types';
import { decodeHtmlEntities, normalizeArticleTitle, normalizeHtmlText } from '@/lib/html-entities';
import { buildDisplaySourceName } from '@/lib/source-display';
import { buildArticleTaxonomy, normalizeSourceCategories } from '@/lib/article-taxonomy';
import { truncatePersistedText } from '@/lib/news-write-helpers';

type NewsApiReadResult = {
  storage: 'postgres' | 'disabled';
  reason?: string;
  generatedAt: string | null;
  totalCount: number;
  totalCountIsEstimate?: boolean;
  hasMore?: boolean;
  items: NewsApiItem[];
};

type NewsApiFiltersResult = {
  storage: 'postgres' | 'disabled';
  reason?: string;
  filters: {
    countries: string[];
    languages: string[];
    sources: string[];
    sections: string[];
  };
};

type NewsApiFilterRow = {
  value: string;
};

type NewsApiReadRow = {
  id: string;
  source: string;
  title: string;
  snippet_original: string | null;
  url: string;
  country: string | null;
  source_country: string | null;
  language: string | null;
  section: string | null;
  primary_section: string | null;
  sections_normalized: string[] | null;
  feed_categories: string[] | null;
  primary_topic: string | null;
  topics: string[] | null;
  publication_datetime: string;
  created_at: string;
  updated_at: string;
};

type NewsApiReadMetaRow = {
  generated_at: string | null;
  total_count: string | null;
};

type ReadStoreDeps = {
  getPool: () => Pool | null;
  ensureSchema: () => Promise<void>;
  poolDisabledReason: string;
  apiSnippetMaxChars: number;
  newsApiMaxFutureMinutes: number;
  validNewsSectionList: readonly string[];
  customerVisibleTitleQualitySql: string;
  buildCustomerVisibleTitleQualitySql: (columnExpression: string) => string;
  normalizeStoredSectionValue: (value: string | null | undefined) => NewsSection;
};

function truncateText(value: string, maxChars: number): string {
  return truncatePersistedText(value, maxChars);
}

// Hangul syllables have no case. Avoid lowercasing every title and snippet for
// these literal searches. Mixed scripts and wildcard queries still use ILIKE.
function hangulTerm(value: string): boolean {
  return /^[가-힣0-9 ]+$/u.test(value) && /[가-힣]/u.test(value);
}

function parseNewsApiFilterList(values: string[] | undefined): string[] {
  return [
    ...new Set(
      (values || [])
        .flatMap((value) => value.split(','))
        .map((item) => item.trim())
        .filter(Boolean)
    )
  ];
}

function mapRowToNewsApiItem(row: NewsApiReadRow, deps: Pick<ReadStoreDeps, 'apiSnippetMaxChars' | 'normalizeStoredSectionValue'>, monitorView: boolean): NewsApiItem {
  const url = decodeHtmlEntities(row.url);
  const title = normalizeArticleTitle(row.title || '', url);
  const snippetText = row.snippet_original ? normalizeHtmlText(row.snippet_original) : '';
  const snippet = snippetText ? truncateText(snippetText, deps.apiSnippetMaxChars) : null;
  // Monitoring consumes the article and source metadata. Its own screening
  // runs separately, so don't reclassify every row during pagination.
  const taxonomy = monitorView ? null : buildArticleTaxonomy({
    storedSection: row.section,
    sourceCategories: row.feed_categories,
    source: row.source,
    url,
    title,
    snippet,
  });
  const storedTopics = normalizeSourceCategories(row.topics);
  const storedSections = normalizeSourceCategories(row.sections_normalized) as NewsSection[];
  const primary = deps.normalizeStoredSectionValue(row.primary_section);
  const resolvedPrimarySection = primary !== 'others'
    ? primary : taxonomy?.primarySection ?? deps.normalizeStoredSectionValue(row.section);
  const resolvedSections = storedSections.length > 0
    ? storedSections.map((section) => deps.normalizeStoredSectionValue(section))
    : taxonomy?.sections ?? [resolvedPrimarySection];
  const resolvedTopics = storedTopics.length > 0 ? storedTopics : taxonomy?.topics ?? [];
  const storedPrimaryTopic = (row.primary_topic || '').trim() || null;

  return {
    id: row.id,
    source: row.source,
    sourceDisplay: buildDisplaySourceName(row.source),
    title,
    snippet,
    url,
    country: row.country,
    sourceCountry: row.source_country?.trim() || null,
    language: row.language,
    primarySection: resolvedPrimarySection,
    sections: resolvedSections,
    primaryTopic: storedPrimaryTopic || resolvedTopics[0] || taxonomy?.primaryTopic || null,
    topics: resolvedTopics,
    sourceCategories: taxonomy?.sourceCategories ?? normalizeSourceCategories(row.feed_categories),
    publicationDatetime: row.publication_datetime,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function readNewsApiMetaWithTimeout(
  db: Pool,
  text: string,
  values: unknown[],
  timeoutMs: number,
): Promise<NewsApiReadMetaRow | null> {
  const client = await db.connect();
  try {
    await client.query('begin');
    await client.query(`set local statement_timeout = '${Math.max(250, Math.floor(timeoutMs))}ms'`);
    const result = await client.query<NewsApiReadMetaRow>(text, values);
    await client.query('commit');
    return result.rows[0] || null;
  } catch {
    try {
      await client.query('rollback');
    } catch {
      // Ignore rollback errors after statement timeout.
    }
    return null;
  } finally {
    client.release();
  }
}

export async function readNewsArticlesForApiWithDeps(
  deps: ReadStoreDeps,
  options: {
    monitorView?: boolean;
    domesticPublishersOnly?: boolean;
    sourceNames?: string[];
    countries?: string[];
    sections?: string[];
    languages?: string[];
    q?: string | null;
    keywords?: string[];
    limit?: number;
    offset?: number;
    hours?: number;
    from?: string | null;
    to?: string | null;
    publicationFrom?: string | null;
    publicationTo?: string | null;
    minCreatedAt?: string | null;
    maxCreatedAt?: string | null;
    minUpdatedAt?: string | null;
    maxUpdatedAt?: string | null;
  }
): Promise<NewsApiReadResult> {
  const db = deps.getPool();
  if (!db) {
    return { storage: 'disabled', reason: deps.poolDisabledReason, generatedAt: null, totalCount: 0, items: [] };
  }
  await deps.ensureSchema();

  const limit = Math.max(1, Math.min(200, Math.floor(options.limit || 100)));
  const offset = Math.max(0, Math.floor(options.offset || 0));
  const sourceNames = parseNewsApiFilterList(options.sourceNames);
  const countries = parseNewsApiFilterList(options.countries);
  const sections = parseNewsApiFilterList(options.sections);
  const languages = parseNewsApiFilterList(options.languages);
  const query = (options.q || '').trim().slice(0, 120);
  const params: unknown[] = [];
  const whereClauses: string[] = [];
  const normalizedSections = [...new Set(sections.map((section) => deps.normalizeStoredSectionValue(section)))];
  const normalizedPublicationSql = 'least(e.publication_datetime, e.created_at)';

  params.push(deps.newsApiMaxFutureMinutes);
  whereClauses.push(`and ${normalizedPublicationSql} <= now() + ($${params.length}::int * interval '1 minute')`);
  whereClauses.push(`and ${deps.buildCustomerVisibleTitleQualitySql('e.title_quality')}`);

  // Filter by publisher origin before the limit. Keep subject and tenant filters intact.
  if (options.domesticPublishersOnly) {
    whereClauses.push(`and lower(trim(e.source_country)) in ('kr','kor','south korea','korea','korea, republic of','korea, south','republic of korea','대한민국','한국')`);
  }

  if (sourceNames.length > 0) {
    params.push(sourceNames);
    whereClauses.push(`and e.source = any($${params.length}::text[])`);
  }

  if (countries.length > 0) {
    params.push(countries);
    whereClauses.push(`and e.country = any($${params.length}::text[])`);
  }

  if (languages.length > 0) {
    params.push(languages);
    whereClauses.push(`and e.language = any($${params.length}::text[])`);
  }

  if (normalizedSections.length > 0) {
    params.push(normalizedSections);
    whereClauses.push(`
      and (
        coalesce(e.sections_normalized, '{}'::text[]) && $${params.length}::text[]
        or (
          coalesce(cardinality(e.sections_normalized), 0) = 0
          and coalesce(nullif(trim(e.section), ''), 'others') = any($${params.length}::text[])
        )
      )
    `);
  }

  if (query) {
    const match = hangulTerm(query) ? 'like' : 'ilike';
    params.push(`%${query}%`);
    whereClauses.push(
      `and (
        e.title_original ${match} $${params.length}
        or e.source ${match} $${params.length}
        or coalesce(e.country, '') ${match} $${params.length}
        or coalesce(array_to_string(e.feed_categories, ' '), '') ${match} $${params.length}
      )`
    );
  }

  if (options.keywords?.length) {
    const match = options.keywords.every(hangulTerm) ? 'like' : 'ilike';
    params.push(options.keywords.map(toKeywordPattern));
    whereClauses.push(`and (
      e.title_original ${match} any($${params.length}::text[])
      or e.snippet_original ${match} any($${params.length}::text[])
    )`);
  }

  const publicationFrom = options.publicationFrom || options.from || null;
  const publicationTo = options.publicationTo || options.to || null;
  const minCreatedAt = options.minCreatedAt || null;
  const maxCreatedAt = options.maxCreatedAt || null;
  const minUpdatedAt = options.minUpdatedAt || null;
  const maxUpdatedAt = options.maxUpdatedAt || null;

  if (publicationFrom) {
    params.push(publicationFrom);
    // Both timestamps are NOT NULL. These lower bounds let PostgreSQL use
    // the existing indexes to narrow the rows before scanning article text.
    whereClauses.push(`and e.publication_datetime >= $${params.length} and e.created_at >= $${params.length}`);
  }
  if (publicationTo) {
    params.push(publicationTo);
    whereClauses.push(`and ${normalizedPublicationSql} <= $${params.length}`);
  }
  if (minCreatedAt) {
    params.push(minCreatedAt);
    whereClauses.push(`and e.created_at >= $${params.length}`);
  }
  if (maxCreatedAt) {
    params.push(maxCreatedAt);
    whereClauses.push(`and e.created_at <= $${params.length}`);
  }
  if (minUpdatedAt) {
    params.push(minUpdatedAt);
    whereClauses.push(`and e.updated_at >= $${params.length}`);
  }
  if (maxUpdatedAt) {
    params.push(maxUpdatedAt);
    whereClauses.push(`and e.updated_at <= $${params.length}`);
  }

  if (!publicationFrom && !publicationTo && !minCreatedAt && !maxCreatedAt && !minUpdatedAt && !maxUpdatedAt) {
    const hours = Math.max(1, Math.min(720, Math.floor(options.hours || 48)));
    params.push(hours);
    const cutoff = `now() - ($${params.length}::int * interval '1 hour')`;
    whereClauses.push(`and e.publication_datetime > ${cutoff} and e.created_at > ${cutoff}`);
  }

  const whereSql = `
    where 1 = 1
    ${whereClauses.join('\n    ')}`;

  const rowParams = [...params, limit + 1, offset];
  const rowLimitIndex = rowParams.length - 1;
  const rowOffsetIndex = rowParams.length;

  const [rowResult, metaResult] = await Promise.all([
    db.query<NewsApiReadRow>(
      `
      select
        e.external_id as id,
        e.source,
        e.title_original as title,
        e.snippet_original,
        e.url,
        e.country,
        e.source_country,
        e.language,
        e.section,
        e.primary_section,
        e.sections_normalized,
        e.feed_categories,
        e.primary_topic,
        e.topics,
        ${normalizedPublicationSql} as publication_datetime,
        e.created_at,
        e.updated_at
      from news_articles e
      ${whereSql}
      order by ${normalizedPublicationSql} desc, e.created_at desc, e.external_id asc
      limit $${rowLimitIndex} offset $${rowOffsetIndex}
      `,
      rowParams
    ),
    // A page already includes one extra row to determine hasMore.
    options.monitorView ? null : readNewsApiMetaWithTimeout(
      db,
      `
        select
          max(e.created_at) as generated_at,
          count(*)::text as total_count
        from news_articles e
        ${whereSql}
      `,
      params,
      1500,
    ),
  ]);

  const hasMore = rowResult.rows.length > limit;
  const visibleRows = hasMore ? rowResult.rows.slice(0, limit) : rowResult.rows;
  const items = visibleRows.map((row) => mapRowToNewsApiItem(row, deps, !!options.monitorView));
  const fallbackGeneratedAt = visibleRows.reduce<string | null>((latest, row) => {
    if (!row.created_at) return latest;
    if (!latest) return row.created_at;
    return new Date(row.created_at).getTime() > new Date(latest).getTime() ? row.created_at : latest;
  }, null);
  const metaRow = metaResult || null;
  const totalCount = metaRow?.total_count
    ? Number(metaRow.total_count)
    : offset + visibleRows.length + (hasMore ? 1 : 0);

  return {
    storage: 'postgres',
    totalCount,
    totalCountIsEstimate: !metaRow && (!options.monitorView || hasMore || (offset > 0 && !visibleRows.length)),
    hasMore,
    generatedAt: metaRow?.generated_at
      ? new Date(metaRow.generated_at).toISOString()
      : fallbackGeneratedAt
        ? new Date(fallbackGeneratedAt).toISOString()
        : null,
    items,
  };
}

export async function readNewsApiFiltersWithDeps(deps: ReadStoreDeps): Promise<NewsApiFiltersResult> {
  const db = deps.getPool();
  if (!db) {
    return {
      storage: 'disabled',
      reason: deps.poolDisabledReason,
      filters: { countries: [], languages: [], sources: [], sections: [] },
    };
  }

  await deps.ensureSchema();

  const [countriesResult, languagesResult, sourcesResult] = await Promise.all([
    db.query<NewsApiFilterRow>(
      `select value
       from (
         select distinct trim(country) as value, lower(trim(country)) as sort_key
         from news_articles
         where country is not null and trim(country) <> ''
           and ${deps.customerVisibleTitleQualitySql}
       ) t
       order by t.sort_key`
    ),
    db.query<NewsApiFilterRow>(
      `select value
       from (
         select distinct trim(language) as value, lower(trim(language)) as sort_key
         from news_articles
         where language is not null and trim(language) <> ''
           and ${deps.customerVisibleTitleQualitySql}
       ) t
       order by t.sort_key`
    ),
    db.query<NewsApiFilterRow>(
      `select value
       from (
         select distinct trim(source) as value, lower(trim(source)) as sort_key
         from news_articles
         where source is not null and trim(source) <> ''
           and ${deps.customerVisibleTitleQualitySql}
       ) t
       order by t.sort_key`
    ),
  ]);

  return {
    storage: 'postgres',
    filters: {
      countries: countriesResult.rows.map((row) => row.value),
      languages: languagesResult.rows.map((row) => row.value),
      sources: sourcesResult.rows.map((row) => row.value),
      sections: [...deps.validNewsSectionList],
    },
  };
}
