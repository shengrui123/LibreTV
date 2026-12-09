import { Converter } from 'opencc-js/t2cn';
import type { SearchResultItem } from './types';

const toSimple = Converter({ from: 't', to: 'cn' });
const clean = (value: string) => value.normalize('NFKC').trim();
export const vodTitleKey = (value: string) => toSimple(clean(value)).toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

const numeral = '[1-9][0-9]?|[一二两三四五六七八九十]{1,3}';
const explicitSeason = new RegExp(`^(.*?)[\\s:：·(\\[]*(?:第\\s*(${numeral})\\s*(?:季|部)|(?:season|part|saison)\\s*(\\d{1,2})|\\s+s\\s*(\\d{1,2}))[)\\]]?$`, 'iu');
const bareSeason = /^(.*?)\s+([1-9]\d?)$/u;
const quality = /\s*(?:\[|【|\(|（)\s*(?:4k|1080p|720p|uhd|hdr|蓝光|高清|国语|粤语|中字|双语|完整版)\s*(?:\]|】|\)|）)$/iu;
const excluded = /(?:预告(?:片)?|花絮|解说|速看|混剪|剪辑版|片段|宣传片|trailer|recap|teaser)[\s\p{P}]*$/iu;

function number(value: string): number {
  if (/^\d+$/u.test(value)) return Number(value);
  const digits = '零一二三四五六七八九';
  const chinese = value.replace('两', '二');
  if (/^[一二三四五六七八九]$/u.test(chinese)) return digits.indexOf(chinese);
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/u.test(chinese)) {
    const [tens, ones] = chinese.split('十');
    return (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0);
  }
  return 0;
}

function identity(value: string) {
  const full = toSimple(clean(value));
  let display = full;
  for (let i = 0; i < 3; i++) display = display.replace(quality, '').trim();
  const match = explicitSeason.exec(display);
  const season = match ? number(match[2] || match[3] || match[4]) : 0;
  const bare = season ? null : bareSeason.exec(display);
  return {
    key: vodTitleKey(display),
    base: vodTitleKey(season ? match![1] : display),
    baseText: (season ? match![1] : display).trim(),
    bareBase: bare ? vodTitleKey(bare[1]) : '',
    bareNumber: bare ? Number(bare[2]) : 0,
    season,
    excluded: excluded.test(display),
  };
}

// Confirmed cross-language release names are data; all titles and sources use the same matcher.
const knownAliases = [
  ['信号 第二季', '第二个信号', '第二次信号', 'The Second Signal', 'Second Signal', 'Signal Part 2', '두 번째 시그널'],
].map(values => ({ names: values, keys: new Set(values.map(vodTitleKey)), canonical: identity(values[0]) }));

function titleIdentity(value: string) {
  const parsed = identity(value);
  const alias = knownAliases.find(item => item.keys.has(parsed.key));
  return alias ? { ...parsed, base: alias.canonical.base, season: alias.canonical.season } : parsed;
}

export function vodReleaseYear(value?: string): string | undefined {
  return value?.trim().match(/^(\d{4})(?:$|[-年])/u)?.[1];
}

function titleMatches(first: string, second: string, sameYear: boolean): boolean {
  const a = titleIdentity(first);
  const b = titleIdentity(second);
  if (!a.key || !b.key || a.excluded !== b.excluded) return false;
  if (a.key === b.key) return true;
  if (a.season && b.season) return a.season === b.season && a.base === b.base;
  const explicit = a.season ? a : b;
  const other = a.season ? b : a;
  if (!explicit.season) return false;
  if (explicit.season === other.bareNumber && explicit.base === other.bareBase) return true;
  return sameYear && explicit.season === 1 && explicit.base === other.base;
}

export function isSameVodTitle(first: string, second: string): boolean {
  return titleMatches(first, second, false);
}

/** Provider-declared alternate names are useful, but never override a conflicting season/year. */
export function matchVodCandidate(title: string, item: Pick<SearchResultItem, 'name' | 'aliases' | 'year'>, year?: string, aliases: string[] = []): boolean {
  const expectedYear = vodReleaseYear(year);
  const candidateYear = vodReleaseYear(item.year);
  if (expectedYear && candidateYear && expectedYear !== candidateYear) return false;
  const sameYear = Boolean(expectedYear && expectedYear === candidateYear);
  const expected = titleIdentity(title);
  const candidate = titleIdentity(item.name);
  if (expected.excluded !== candidate.excluded || (expected.season && candidate.season && expected.season !== candidate.season)) return false;
  if (titleMatches(title, item.name, sameYear)) return true;
  // A season-specific search may not select an unnumbered entry just because its alias says so.
  if (expected.season && !candidate.season && candidate.bareNumber !== expected.season && !sameYear) return false;
  return aliases.some(alias => titleMatches(alias, item.name, sameYear)) ||
    Boolean(item.aliases?.some(alias => titleMatches(title, alias, sameYear)));
}

export function pickVodCandidate<T extends Pick<SearchResultItem, 'name' | 'aliases' | 'year'>>(title: string, candidates: T[], year?: string, aliases: string[] = []): T | undefined {
  const matches = candidates.filter(item => matchVodCandidate(title, item, year, aliases));
  const expectedYear = vodReleaseYear(year);
  const dated = expectedYear ? matches.filter(item => vodReleaseYear(item.year) === expectedYear) : [];
  const available = dated.length ? dated : matches;
  if (!expectedYear && new Set(available.map(item => vodReleaseYear(item.year)).filter(Boolean)).size > 1) return undefined;
  return available.find(item => vodTitleKey(title) === vodTitleKey(item.name)) ?? available[0];
}

/** At most two retries per enabled source, and only after no compatible title was found. */
export function vodAlternateQueries(title: string, aliases: string[] = [], toTraditional?: (text: string) => string): string[] {
  const query = clean(title);
  const parsed = identity(query);
  const known = knownAliases.find(item => item.keys.has(parsed.key) ||
    (parsed.bareBase === item.canonical.base && parsed.bareNumber === item.canonical.season));
  const options = [
    ...aliases.flatMap(alias => [toSimple(clean(alias)), clean(alias)]),
    ...(known ? known.names.slice(0, 2) : [
      toSimple(query),
      ...(parsed.season ? [parsed.baseText + ' ' + parsed.season, parsed.baseText] : []),
      ...(toTraditional ? [toTraditional(query)] : []),
      query.replace(/[\p{P}\p{S}]+/gu, ' ').replace(/\s+/g, ' ').trim(),
    ]),
  ];
  // Use literal request strings here: simplified/traditional spellings and spaces can change provider results.
  return [...new Set(options.filter(item => item && item !== title && item.length <= 100))].slice(0, 2);
}
