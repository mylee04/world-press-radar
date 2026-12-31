import { knownCountry } from './foreign-monitor';
import { publisherCountry } from './policy-coverage';

const collator = new Intl.Collator('ko', {numeric:true});
const countryNames = new Intl.DisplayNames('ko', {type:'region'});

export function countryFilterName(raw:string) {
  const code = publisherCountry(raw);
  return code ? countryNames.of(code) || code : knownCountry(raw) ? raw.trim() : '미확인';
}

export type ArticleField<T> = {
  id: string;
  label: string;
  value: (row:T) => string | string[];
  display?: (value:string) => string;
  hint?: string;
};
export type Selections = Record<string, string[]>;

// Within a field any selected value matches. Different fields must all match.
// Count each option without its own field so adding a second value remains possible.
export function filterArticles<T>(base:T[], fields:ArticleField<T>[], selections:Selections, available = base, countIf?:(row:T)=>boolean) {
  const facets = fields.map(field => {
    const selected = new Set(selections[field.id]);
    const counts = new Map<string,number>();
    const read = (row:T) => {
      const value = field.value(row);
      return Array.isArray(value) ? [...new Set(value)] : [value];
    };
    // Keep zero-count and recently disappeared selections removable.
    for (const key of selected) counts.set(key, 0);
    if (base !== available) {
      for (const row of available) for (const key of read(row)) counts.set(key, 0);
    }
    return {field, selected, counts, read};
  });
  const rows = base.filter(row => {
    const values = facets.map(f => f.read(row));
    const misses = facets.map(({selected}, i) => selected.size > 0 && !values[i].some(v => selected.has(v)));
    const missed = misses.filter(Boolean).length;
    const inView = !countIf || countIf(row);
    facets.forEach(({counts}, i) => {
      const countHere = inView && (missed === 0 || (missed === 1 && misses[i]));
      for (const v of values[i]) counts.set(v, (counts.get(v) ?? 0) + Number(countHere));
    });
    return !missed;
  });
  const groups = facets.map(({field, selected, counts}) => ({
    id: field.id, label: field.label, hint: field.hint, selected,
    options: Array.from(counts, ([key, count]) => ({
      key, count, label: field.display?.(key) || key,
    })).sort((a,b) => Number(!a.count) - Number(!b.count) || collator.compare(a.label, b.label)),
  }));
  return {rows, groups};
}
