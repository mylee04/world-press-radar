export const MAX_NEWS_KEYWORDS = 30;
export const MAX_NEWS_KEYWORD_LENGTH = 80;
export const NEWS_KEYWORD_ERROR =
  `Use at most ${MAX_NEWS_KEYWORDS} keyword parameters, each with 1 to ${MAX_NEWS_KEYWORD_LENGTH} characters.`;

// A comma can be part of a name. Only separate terms at repeated query parameters.
// Invalid input returns null so a malformed search never silently becomes an unfiltered one.
export function parseNewsKeywords(params: URLSearchParams): string[] | null {
  const terms = params.getAll('keyword').map((value) => value.trim());
  if (terms.length > MAX_NEWS_KEYWORDS || terms.some((term) =>
    !term || term.includes('\0') || [...term].length > MAX_NEWS_KEYWORD_LENGTH
  )) return null;
  return [...new Set(terms)];
}

// PostgreSQL LIKE ANY uses backslash as the default escape character.
export function toKeywordPattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, '\\$&')}%`;
}
